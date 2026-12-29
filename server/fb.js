// American Patriot News: Facebook story column, link submissions, and Post Drafts.
// Drafts persist in DATA_DIR/fb.json (use a Render persistent disk in production) and,
// when configured, the same Key Value store as Posted marks.
import fs from 'node:fs';
import path from 'node:path';
import { has } from './env.js';
import { get, parseRss, articleMeta, findCoverage, textChars, isJunkImageUrl, filterStoryPhotos } from './feeds.js';
import * as AI from './ai.js';
import { cleanUserText, countWords } from './fbstyle.js';
import { kvGet, kvSet, kvEnabled } from './marks.js';
import * as XSheet from './xsheet.js';
import * as Bot from './bot.js';

const KV_KEY = 'exx:fb';
const DAY = 864e5;
const ROSTER = [
  { re: /nick shirley/i, tag: 'hero', who: 'Nick Shirley', weight: 10 },
  { re: /marco rubio/i, tag: 'hero', who: 'Marco Rubio', weight: 9 },
  { re: /clarence thomas/i, tag: 'hero', who: 'Clarence Thomas', weight: 9 },
  { re: /josh hawley|senator hawley/i, tag: 'hero', who: 'Josh Hawley', weight: 9 },
  { re: /\b(speaker|rep\.?|mike)\s+johnson\b|\bjohnson\b(?=[^.]{0,40}\b(speaker|house gop|congress)\b)/i, tag: 'hero', who: 'Mike Johnson', weight: 8 },
  { re: /ilhan omar/i, tag: 'villain', who: 'Ilhan Omar', weight: 10 },
  { re: /zohran mamdani/i, tag: 'villain', who: 'Zohran Mamdani', weight: 10 },
  { re: /abdul el[-\s]?sayed/i, tag: 'villain', who: 'Abdul El-Sayed', weight: 10 },
  { re: /michelle obama/i, tag: 'villain', who: 'Michelle Obama', weight: 8 },
  { re: /gavin newsom/i, tag: 'villain', who: 'Gavin Newsom', weight: 8 },
];
const TOPICS = [
  { test: t => /\d/.test(t) && /\b(chicago|new york|nyc|san francisco|los angeles|philadelphia|baltimore|portland|minneapolis)\b/i.test(t) && /\b(homicide|murder|killed|shot|shooting|crime|carjack|robbery|percent|%)\b/i.test(t), tag: 'numbers', weight: 6 },
  { test: t => /\b(ten commandments|school prayer|religious liberty|in god we trust|christmas display|heritage)\b/i.test(t) && /\b(bill|law|act|court|ban|blocked|judge|congress|senate|house)\b/i.test(t), tag: 'faith', weight: 6 },
  { test: t => /\b(sentenced|convicted|indicted|guilty|arrested|charged)\b/i.test(t) && /\b(doj|fbi|justice department|u\.s\. attorney|attorney general)\b/i.test(t), tag: 'justice', weight: 5 },
  { test: t => /\b(biological male|transgender athlete|title ix|women's sports|men in women's)\b/i.test(t), tag: 'culture', weight: 6 },
  { test: t => /\b(rescued|saved)\b/i.test(t) && /\b(child|baby|toddler|family|stranger)\b/i.test(t) && /\b(video|viral|footage|bodycam)\b/i.test(t), tag: 'heroics', weight: 5 },
];
const QUERIES = [
  ...ROSTER.map(r => ({ q: '"' + r.who + '"', tag: r.tag, who: r.who })),
  { q: '(Chicago OR "New York" OR "San Francisco" OR Philadelphia) (homicide OR "crime rate" OR carjacking) (percent OR record OR surged OR soared)', tag: 'numbers', who: '' },
  { q: '"Ten Commandments" OR "school prayer" OR "religious liberty" (bill OR law OR ban OR court OR blocked)', tag: 'faith', who: '' },
  { q: '(DOJ OR FBI OR "Justice Department") (sentenced OR indicted OR convicted OR arrested)', tag: 'justice', who: '' },
  { q: '"biological male" OR "Title IX" OR "women\'s sports" (school OR athlete OR ban OR girl)', tag: 'culture', who: '' },
];

const state = { stories: [], drafts: [], siteMarks: {}, status: '', error: '', updated: 0, refreshing: false };
let file = '', ready = false, kvReadable = false;
const flying = new Map();
let refreshRun = null;
let persistLatest = null, persistRun = null;

const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);
const sid = url => 'fb-' + Buffer.from(String(url)).toString('base64url').slice(-22);
const did = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const bad = (message, code = 400) => Object.assign(new Error(message), { code });

export function inQuiet(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour >= 18 || hour < 8;
}

function classify(title, summary, fallback) {
  const blob = `${title || ''} ${summary || ''}`;
  if (/boris johnson|dwayne johnson|magic johnson/i.test(blob) && !/mike johnson|speaker johnson/i.test(blob)) {
    /* skip the Johnson false friends unless a roster pattern still hits below */
  }
  for (const r of ROSTER) {
    if (!r.re.test(title) && !r.re.test(blob)) continue;
    if (r.who === 'Mike Johnson' && /boris johnson|dwayne johnson|magic johnson/i.test(blob) && !/mike johnson|speaker johnson|rep\.?\s+johnson/i.test(blob)) continue;
    return { tag: r.tag, who: r.who, score: r.weight + (r.re.test(title) ? 3 : 0) };
  }
  for (const t of TOPICS) if (t.test(title) || t.test(blob)) return { tag: t.tag, who: '', score: t.weight };
  if (fallback?.tag) return { tag: fallback.tag, who: fallback.who || '', score: 4 };
  return null;
}

const tokens = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 3));
function sameStory(a, b) {
  if (a.url && b.url && a.url === b.url) return true;
  const A = tokens(a.title), B = tokens(b.title);
  if (!A.size || !B.size) return false;
  const small = Math.min(A.size, B.size);
  const shared = [...A].filter(w => B.has(w)).length;
  return shared / small >= 0.72;
}

function publicStory(s) {
  return {
    id: s.id, title: s.title, url: s.url, pubUrl: s.pubUrl || '', src: s.src || '', summary: s.summary || '',
    image: s.image || '', images: s.images || [], ts: s.ts || s.added || 0, added: s.added || 0,
    tag: s.tag || '', who: s.who || '', origin: s.origin || 'feed', kind: s.kind || 'news',
    score: s.score || 0,
  };
}
function publicDraft(d) {
  const { extra, botToken, botTokenExp, copyLocked, gen, ...rest } = d;
  if (rest.posted) rest.posted = normalizePosted(rest.posted);
  return rest;
}

function activeDraftFor(storyId) {
  return state.drafts.find(d => d.storyId === storyId && !d.posted);
}

export function visibleStories() {
  const now = Date.now();
  return state.stories.filter(s => {
    const age = now - (s.added || 0);
    if (s.origin === 'link') return age < DAY;
    if (age > 7 * DAY) return false;
    if (activeDraftFor(s.id)) return false;
    return true;
  }).sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

export function snapshot() {
  return {
    stories: visibleStories().map(publicStory),
    drafts: state.drafts.map(publicDraft),
    siteMarks: publicMarks(),
    status: state.status,
    error: state.error,
    updated: state.updated,
    refreshing: state.refreshing,
    quiet: inQuiet(),
  };
}

function writeAtomic(target, body) {
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, target);
}

function snapshotBody() {
  return JSON.stringify({ stories: state.stories, drafts: state.drafts, siteMarks: state.siteMarks, status: state.status, error: state.error, updated: state.updated });
}

async function pumpPersist() {
  while (persistLatest != null) {
    const payload = persistLatest;
    persistLatest = null;
    if (!kvEnabled() || !kvReadable) continue;
    try {
      await kvSet(KV_KEY, payload);
    } catch (e) {
      log('facebook drafts: Key Value save failed:', e.message, `(${payload.length} bytes)`);
    }
  }
}

function queuePersist(body) {
  persistLatest = body;
  if (!persistRun) {
    persistRun = pumpPersist().finally(() => {
      persistRun = null;
      if (persistLatest != null) queuePersist(persistLatest);
    });
  }
  return persistRun;
}

function save() {
  state.updated = Date.now();
  const body = snapshotBody();
  try { if (file) writeAtomic(file, body); }
  catch (e) { log('facebook drafts: disk save failed:', e.message); }
  queuePersist(body);
}

export function isReady() { return ready; }
export async function flushPersist() {
  while (persistRun || persistLatest != null) {
    if (!persistRun && persistLatest != null) queuePersist(persistLatest);
    await (persistRun || Promise.resolve());
  }
}

export async function init(dataDir) {
  await Bot.initTokens(dataDir);
  file = path.join(dataDir, 'fb.json');
  let best = null;
  try { best = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { best = null; }
  if (kvEnabled()) {
    try {
      const remote = await kvGet(KV_KEY);
      kvReadable = true;
      if (remote) {
        const parsed = JSON.parse(remote);
        if ((parsed.updated || 0) >= (best?.updated || 0)) best = parsed;
      }
    } catch (e) {
      kvReadable = false;
      log('facebook drafts: Key Value load failed, using disk copy:', e.message);
    }
  }
  state.stories = Array.isArray(best?.stories) ? best.stories : [];
  state.drafts = Array.isArray(best?.drafts) ? best.drafts : [];
  state.updated = best?.updated || 0;
  state.error = '';
  const now = Date.now();
  state.stories = state.stories.filter(s => s?.id && s?.title && now - (s.added || 0) < (s.origin === 'link' ? DAY : 7 * DAY));
  for (const d of state.drafts) d.posted = normalizePosted(d.posted);
  rebuildMarks();
  ready = true;
  if (best) save();
  for (const d of state.drafts) if (d.status === 'generating') kick(d);
  log(`facebook drafts: ${state.drafts.length}, stories: ${state.stories.length}`);
}

function fromPoolItem(item) {
  if (!item?.title || !item?.url) return null;
  const hit = classify(item.title, item.summary || '');
  if (!hit) return null;
  if (/\b(opinion|op-ed|editorial)\b/i.test(item.title) && !hit.who) return null;
  const url = item.pubUrl || item.url;
  return {
    id: sid(item.url),
    title: item.title, url: item.url, pubUrl: item.pubUrl || (/news\.google\.com/.test(item.url) ? '' : item.url),
    src: item.src || hostOf(url), summary: (item.summary || '').slice(0, 500),
    image: item.image || '', images: item.images || (item.image ? [item.image] : []),
    ts: item.ts || Date.now(), tag: hit.tag, who: hit.who, score: hit.score + (/fox news|nypost|new york post/i.test(item.src || '') ? 2 : 0),
    origin: 'feed', kind: 'news',
  };
}

function fromRss(raw, fallback) {
  let title = String(raw.title || '').replace(/\s+-\s+[^-]+$/, '').trim();
  const link = unwrap(raw.link);
  if (!title || !link || title.split(/\s+/).length < 4) return null;
  const hit = classify(title, raw.desc || '', fallback);
  if (!hit) return null;
  if (/\b(opinion|op-ed|editorial)\b/i.test(title) && !hit.who) return null;
  const google = /news\.google\.com/.test(raw.link || '');
  return {
    id: sid(link),
    title, url: raw.link || link, pubUrl: google ? '' : link,
    src: raw.source || hostOf(link), summary: google ? '' : String(raw.desc || '').slice(0, 500),
    image: raw.image || '', images: raw.image ? [raw.image] : [],
    ts: raw.ts || Date.now(), tag: hit.tag, who: hit.who,
    score: hit.score + (/fox news|nypost|new york post/i.test(raw.source || '') ? 2 : 0),
    origin: 'feed', kind: 'news',
  };
}

function unwrap(link) {
  try {
    const u = new URL(link);
    const inner = u.searchParams.get('url');
    if (inner && /bing\.com$/i.test(u.hostname)) return inner;
  } catch { /* keep */ }
  return link;
}

function mergeStories(incoming) {
  for (const item of incoming) {
    if (!item) continue;
    const prev = state.stories.find(s => s.id === item.id || sameStory(s, item));
    if (prev) {
      const origin = prev.origin === 'link' ? 'link' : (item.origin || prev.origin);
      const added = prev.added || Date.now();
      Object.assign(prev, item, { id: prev.id, added, origin, image: item.image || prev.image, images: (item.images?.length ? item.images : prev.images) || [] });
    } else {
      item.added = Date.now();
      state.stories.push(item);
    }
  }
  const now = Date.now();
  state.stories = state.stories.filter(s => now - (s.added || 0) < (s.origin === 'link' ? DAY : 7 * DAY));
  const links = state.stories.filter(s => s.origin === 'link');
  let rest = state.stories.filter(s => s.origin !== 'link');
  const ranked = rest.sort((a, b) => (b.score || 0) - (a.score || 0) || (b.ts || 0) - (a.ts || 0));
  const fresh = ranked.filter(s => now - s.added < DAY);
  const old = ranked.filter(s => now - s.added >= DAY);
  const keep = fresh.slice(0, 25);
  state.stories = [...keep, ...old.slice(0, Math.max(0, 25 - keep.length)), ...links];
}

async function mapLimit(items, n, fn) {
  const q = [...items];
  const run = async () => { while (q.length) await fn(q.shift()); };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

async function searchOne(q) {
  const g = await get('https://news.google.com/rss/search?q=' + encodeURIComponent(q.q + ' when:2d') + '&hl=en-US&gl=US&ceid=US:en', { timeout: 12000 }).catch(() => null);
  let items = g?.ok ? parseRss(g.data || '') : [];
  if (items.length < 1) {
    const b = await get('https://www.bing.com/news/search?q=' + encodeURIComponent(q.q) + '&format=rss&qft=sortbydate%3d%221%22&setlang=en-US', { timeout: 12000 }).catch(() => null);
    if (b?.ok) items = parseRss(b.data || '');
  }
  return items.slice(0, 5).map(raw => fromRss(raw, q)).filter(Boolean);
}

function enrichSoon() {
  const need = visibleStories().filter(s => !s.image).slice(0, 6);
  for (const s of need) {
    articleMeta(s.pubUrl || s.url, { title: s.title, src: s.src }).then(m => {
      if (!m) return;
      if (m.image) s.image = m.image;
      if (m.images?.length) s.images = m.images;
      if (m.description && !s.summary) s.summary = m.description.slice(0, 400);
      save();
    }).catch(() => {});
  }
}

export function absorb(items) {
  if (!ready || inQuiet()) return snapshot();
  const incoming = (items || []).map(fromPoolItem).filter(Boolean);
  if (!incoming.length) return snapshot();
  mergeStories(incoming);
  state.status = `Updated just now · ${visibleStories().length} stories`;
  save();
  return snapshot();
}

export function refresh({ manual = false, pool = [] } = {}) {
  if (refreshRun) return refreshRun;
  if (!manual && inQuiet()) {
    state.status = `Quiet hours (6pm to 8am PT). ${visibleStories().length} stories held.`;
    return Promise.resolve(snapshot());
  }
  state.refreshing = true;
  state.status = 'Searching now…';
  refreshRun = (async () => {
    try {
      const found = [];
      await mapLimit(QUERIES, 4, async q => { try { found.push(...await searchOne(q)); } catch { /* one query can fail */ } });
      const incoming = [...found, ...(pool || []).map(fromPoolItem).filter(Boolean)];
      mergeStories(incoming);
      state.error = '';
      state.status = `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${visibleStories().length} stories`;
      log(`facebook stories: ${visibleStories().length}`);
      enrichSoon();
    } catch (e) {
      state.error = e.message || 'Search failed';
      state.status = 'Last search failed: ' + state.error;
      log('facebook search failed', state.error);
    } finally {
      state.refreshing = false;
      save();
    }
    return snapshot();
  })();
  refreshRun.finally(() => { refreshRun = null; });
  return refreshRun;
}

export function start(getPool) {
  const run = (manual = false) => refresh({ manual, pool: typeof getPool === 'function' ? getPool() : [] }).catch(e => log('fb refresh', e.message));
  if (!inQuiet()) run(false);
  else state.status = `Quiet hours (6pm to 8am PT). ${visibleStories().length} stories held.`;
  setInterval(() => run(false), 30 * 60e3);
}

function must(id) {
  const d = state.drafts.find(x => x.id === id);
  if (!d) throw bad('Draft not found', 404);
  return d;
}

function newDraft(story, origin) {
  return {
    id: did(),
    storyId: story.id,
    origin,
    source: {
      title: story.title || '', url: story.url || '', pubUrl: story.pubUrl || '', src: story.src || '',
      summary: story.summary || '', image: story.image || '', images: story.images || [],
      dateText: story.dateText || '', account: story.account || '', rank: story.rank || 0,
      kind: story.kind || (origin.startsWith('x') ? 'x' : 'news'),
    },
    headline: '', body: '', words: 0,
    status: 'generating', error: '',
    writer: '', writingWith: '',
    sources: story.url ? [{ url: story.url, title: story.title || story.url, src: story.src || hostOf(story.url), added: Date.now() }] : [],
    images: [],
    picked: [],
    removedImages: [],
    notes: story.notes || '',
    extra: '',
    graphic: null,
    scheduleAt: '', scheduleNote: '',
    posted: null,
    created: Date.now(), updated: Date.now(),
  };
}

const STORY_PHOTO_CAP = 4;
function uploadedImages(draft) {
  return (draft.images || []).filter(i => i?.url && (String(i.url).startsWith('data:image/') || String(i.id || '').startsWith('up')));
}
function applyImages(draft, art) {
  const removed = new Set((draft.removedImages || []).map(String));
  const urls = [];
  const push = u => {
    if (!u || urls.length >= STORY_PHOTO_CAP) return;
    if (String(u).startsWith('data:image/')) return;
    if (!/^https?:/i.test(u) || isJunkImageUrl(u) || removed.has(u) || urls.includes(u)) return;
    urls.push(u);
  };
  const candidates = [draft.source.image, art?.image, ...(art?.images || []), ...(draft.source.images || [])];
  for (const u of filterStoryPhotos(candidates, draft.source.image || art?.image || '')) push(u);
  const story = urls.map((url, i) => ({ id: 'img' + i, url }));
  const uploaded = uploadedImages(draft).filter(i => !removed.has(i.url));
  draft.images = [...story, ...uploaded].slice(0, 8);
  const keep = new Set(draft.images.map(i => i.id));
  const prevPicked = (draft.picked || []).filter(id => keep.has(id));
  draft.picked = (prevPicked.length ? prevPicked : draft.images.slice(0, 4).map(i => i.id)).slice(0, 4);
  if (!draft.graphic?.custom && draft.images.length) {
    draft.graphic = {
      layout: 'auto', autoFit: true, headlineSize: 105, watermark: true, custom: false, active: 0,
      photos: draft.images.filter(i => draft.picked.includes(i.id)).slice(0, 4).map(i => ({ url: i.url, zoom: 100, panX: 0, panY: 0 })),
    };
  } else if (draft.graphic?.photos) {
    const have = new Set(draft.images.map(i => i.url));
    draft.graphic.photos = draft.graphic.photos.filter(p => have.has(p.url));
  }
}

async function readMaterial(draft) {
  const notes = draft.notes || '';
  const kind = draft.source.kind || 'news';
  if (kind === 'x') {
    const tweet = draft.source.title || '';
    const art = { tweet, paragraphs: [], images: [], image: draft.source.image || '', ok: false };
    const links = [...tweet.matchAll(/https?:\/\/[^\s)]+/g)].map(m => m[0]).filter(u => !/x\.com|twitter\.com/i.test(u)).slice(0, 2);
    for (const u of links) {
      const page = await articleMeta(u, { fresh: true, title: tweet.slice(0, 180), src: draft.source.src }).catch(() => null);
      if (page && textChars(page) > textChars(art)) Object.assign(art, page, { tweet });
    }
    if (textChars(art) < 400 && notes.length < 200 && has.ai) {
      art.research = await AI.research({ title: tweet.slice(0, 240), src: draft.source.src || 'X', url: draft.source.url, summary: tweet, kind: 'x' }, tweet).catch(() => null);
    }
    const chars = tweet.length + textChars(art) + String(art.research || '').length + notes.length;
    art.ok = chars >= 140;
    if (!art.ok) art.error = 'Could not read the full post, so no write-up was saved.';
    return art;
  }
  let art = await articleMeta(draft.source.pubUrl || draft.source.url, { fresh: true, title: draft.source.title, src: draft.source.src }).catch(() => null);
  art = { ...(art || { paragraphs: [], blocked: true }) };
  if (textChars(art) < 800) art.coverage = await findCoverage(draft.source.title, { exclude: art.url || '' }).catch(() => null);
  if (textChars(art) + textChars(art.coverage) < 800 && notes.length < 400 && has.ai) {
    art.research = await AI.research({
      title: draft.source.title, src: draft.source.src || '', url: draft.source.pubUrl || draft.source.url,
      summary: draft.source.summary || '', kind: 'news',
    }, [draft.source.summary, art.description, notes].filter(Boolean).join('\n')).catch(() => null);
  }
  const chars = textChars(art) + textChars(art.coverage) + String(art.research || '').length + notes.length + String(draft.extra || '').length;
  art.ok = chars >= 500;
  if (!art.ok) art.error = 'Could not read the full article, so no write-up was saved.';
  return art;
}

function botCopyReady(draft) {
  return !!(draft && draft.status === 'ready' && draft.writer === 'bot' && draft.headline && draft.body);
}

function rememberStory(draft, art) {
  const story = state.stories.find(s => s.id === draft.storyId);
  // Source metadata only. Never copy a fetched article title onto the draft headline.
  if (art?.title && (!draft.source.title || draft.source.title === 'Reading link…')) draft.source.title = art.title;
  if (art?.description && !draft.source.summary) draft.source.summary = String(art.description).slice(0, 400);
  if (!story) return;
  if (art?.title && (!story.title || story.title === 'Reading link…')) story.title = art.title;
  if (art?.image && !story.image) story.image = art.image;
  if (art?.images?.length) story.images = art.images;
  if (art?.description && !story.summary) story.summary = String(art.description).slice(0, 400);
  if (art?.url && !story.pubUrl) story.pubUrl = art.url;
}

function keepDraftCopy(draft, headline, body, writer) {
  draft.headline = headline;
  draft.body = body;
  draft.writer = writer;
}

function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]);
}

function collectArticleText(draft, art) {
  const chunks = [
    ...(art?.paragraphs || []),
    ...((art?.coverage?.paragraphs) || []),
    art?.research || '',
    art?.tweet || '',
    draft.notes || '',
    draft.extra || '',
    draft.source?.summary || '',
  ];
  return Bot.trimArticleText(chunks.filter(Boolean).join('\n\n'));
}

function applyLateMaterial(draft, art, gen) {
  const live = state.drafts.find(d => d.id === draft.id);
  if (!live || live !== draft || (gen != null && draft.gen !== gen) || !art) return;
  const headline = draft.headline;
  const body = draft.body;
  const writer = draft.writer;
  rememberStory(draft, art);
  applyImages(draft, art);
  // A late title fetch may fill source metadata and photos. It must not rewrite the write-up.
  keepDraftCopy(draft, headline, body, writer);
  draft.updated = Date.now();
  save();
}

async function quickMaterial(draft) {
  const kind = draft.source.kind || 'news';
  const gen = draft.gen;
  if (kind === 'x') {
    const tweet = draft.source.title || '';
    const art = { tweet, paragraphs: [], images: [], image: draft.source.image || '', title: tweet, ok: true };
    const links = [...tweet.matchAll(/https?:\/\/[^\s)]+/g)].map(m => m[0]).filter(u => !/x\.com|twitter\.com/i.test(u)).slice(0, 1);
    if (links[0]) {
      const pending = articleMeta(links[0], { fresh: true, title: tweet.slice(0, 180), src: draft.source.src }).catch(() => null);
      const page = await withTimeout(pending, Bot.articleFetchMs(), null);
      if (page) Object.assign(art, page, { tweet });
      else pending.then(late => applyLateMaterial(draft, late, gen)).catch(() => {});
    }
    return art;
  }
  const pending = articleMeta(draft.source.pubUrl || draft.source.url, { fresh: false, title: draft.source.title, src: draft.source.src }).catch(() => null);
  const art = await withTimeout(pending, Bot.articleFetchMs(), null);
  if (!art) pending.then(late => applyLateMaterial(draft, late, gen)).catch(() => {});
  return art || { paragraphs: [], title: draft.source.title || '', blocked: true };
}

function applyReadyGraphic(draft) {
  if (!draft.graphic?.custom && draft.images.length) {
    draft.graphic = {
      layout: 'auto', autoFit: true, headlineSize: 105, watermark: true, custom: false, active: 0,
      photos: draft.images.slice(0, 4).map(i => ({ url: i.url, zoom: 100, panX: 0, panY: 0 })),
    };
  }
}

async function runSiteDraft(draft) {
  if (botCopyReady(draft) || draft.copyLocked) return;
  draft.writingWith = 'site';
  draft.updated = Date.now();
  save();
  if (!has.ai) throw Object.assign(new Error('AI key missing.'), { code: 'NO_AI' });
  const art = await readMaterial(draft);
  if (botCopyReady(draft)) return;
  rememberStory(draft, art);
  applyImages(draft, art);
  if (!art.ok) {
    if (botCopyReady(draft)) return;
    draft.status = 'error';
    draft.error = art.error || 'Could not read the full source, so no write-up was saved.';
    draft.writingWith = '';
    draft.updated = Date.now();
    save();
    return;
  }
  const post = await AI.generateFacebookPost({
    title: draft.source.title, src: draft.source.account || draft.source.src, url: draft.source.url,
    kind: draft.source.kind || 'news', dateText: draft.source.dateText || '',
    summary: draft.source.summary || '', notes: draft.notes || '', extra: draft.extra || '',
  }, art);
  if (botCopyReady(draft) || draft.copyLocked) return;
  draft.headline = post.headline;
  draft.body = post.body;
  draft.words = post.words;
  draft.status = 'ready';
  draft.error = '';
  draft.writer = 'site';
  draft.writingWith = '';
  applyReadyGraphic(draft);
}

async function tryBotDraft(draft) {
  if (!Bot.botConfigured()) return false;
  draft.writingWith = 'bot';
  draft.updated = Date.now();
  save();
  let art = {};
  try { art = await quickMaterial(draft); } catch { art = {}; }
  rememberStory(draft, art);
  applyImages(draft, art);
  if (botCopyReady(draft)) return true;
  const { token } = Bot.issueToken(draft.id);
  const payload = Bot.packWebhookPayload({
    draftId: draft.id,
    callbackUrl: Bot.callbackUrl(),
    callbackToken: token,
    storyUrl: draft.source.pubUrl || draft.source.url || '',
    title: (art?.title || draft.source.title || '').slice(0, 400),
    articleText: collectArticleText(draft, art),
  });
  const waiting = Bot.waitForCallback(draft.id, Bot.callbackWaitMs());
  try {
    await Bot.postWebhook(payload);
  } catch (e) {
    log('bot webhook failed', draft.id, e.message);
    Bot.dropToken(draft.id);
    Bot.cancelWait(draft.id);
    await waiting.catch(() => false);
    return botCopyReady(draft);
  }
  const arrived = await waiting;
  if (botCopyReady(draft)) return true;
  Bot.dropToken(draft.id);
  if (!arrived) log('bot callback timed out', draft.id);
  return false;
}

async function runDraft(draft) {
  draft.gen = (draft.gen || 0) + 1;
  draft.status = 'generating';
  draft.error = '';
  draft.headline = '';
  draft.body = '';
  draft.words = 0;
  draft.writer = '';
  draft.writingWith = '';
  draft.copyLocked = false;
  draft.updated = Date.now();
  save();
  try {
    applyImages(draft, {});
    const wrote = await tryBotDraft(draft);
    if (wrote || botCopyReady(draft)) {
      draft.updated = Date.now();
      save();
      return;
    }
    if (botCopyReady(draft)) return;
    draft.writingWith = 'site';
    draft.updated = Date.now();
    save();
    await runSiteDraft(draft);
  } catch (e) {
    if (botCopyReady(draft)) return;
    draft.status = 'error';
    draft.error = e.code === 'NO_AI' ? e.message : (e.message || 'Write-up failed.');
    draft.writingWith = '';
    log('fb draft failed', draft.id, draft.error);
  }
  if (botCopyReady(draft)) return;
  draft.updated = Date.now();
  save();
}

export function applyBotCallback({ draftId, token, headline, body } = {}) {
  const id = String(draftId || '');
  const d = state.drafts.find(x => x.id === id);
  if (!d) throw bad('Draft not found', 404);
  const check = Bot.consumeToken(id, token);
  if (!check.ok) throw bad('Invalid callback token', 401);
  if (d.posted) throw bad('Draft is already posted', 409);
  if (d.status !== 'generating' || d.writingWith !== 'bot') throw bad('Draft is not waiting for a write-up', 409);
  const head = cleanUserText(String(headline ?? '')).slice(0, 400);
  const text = cleanUserText(String(body ?? '')).slice(0, 8000);
  if (!head || !text) throw bad('Headline and body are required');
  d.headline = head;
  d.body = text;
  d.words = countWords([d.headline, d.body].filter(Boolean).join('\n\n'));
  d.status = 'ready';
  d.error = '';
  d.writer = 'bot';
  d.writingWith = '';
  d.copyLocked = true;
  applyReadyGraphic(d);
  d.updated = Date.now();
  save();
  Bot.notifyCallback(d.id);
  return publicDraft(d);
}

export function seedDraft(fields = {}) {
  const story = {
    id: String(fields.storyId || 'test-story'),
    title: String(fields.title || 'Test story headline for a draft'),
    url: String(fields.url || 'https://example.com/story'),
    pubUrl: String(fields.url || 'https://example.com/story'),
    src: 'Test', summary: String(fields.summary || 'Summary text'),
    image: '', images: [], ts: Date.now(), kind: 'news',
  };
  const d = newDraft(story, 'news');
  if (fields.id) d.id = String(fields.id).slice(0, 40);
  d.status = fields.status || 'generating';
  d.writingWith = fields.writingWith || '';
  d.headline = fields.headline || '';
  d.body = fields.body || '';
  state.drafts.unshift(d);
  save();
  return publicDraft(d);
}

function kick(draft) {
  if (flying.has(draft.id)) return flying.get(draft.id);
  const job = runDraft(draft).finally(() => flying.delete(draft.id));
  flying.set(draft.id, job);
  return job;
}

export function createFromStory(id) {
  const story = state.stories.find(s => s.id === id);
  if (!story) throw bad('That story is no longer in the column.', 404);
  const existing = state.drafts.find(d => d.storyId === story.id && !d.posted);
  if (existing) return publicDraft(existing);
  const draft = newDraft(story, 'facebook');
  state.drafts.unshift(draft);
  save();
  kick(draft);
  return publicDraft(draft);
}

export function createFromNews(item = {}) {
  const url = String(item.pubUrl || item.url || '').trim().slice(0, 800);
  const title = String(item.title || '').trim().slice(0, 400);
  if (!title && !url) throw bad('That story is missing a title.');
  const storyId = String(item.id || sid(url || title)).slice(0, 40);
  const existing = state.drafts.find(d => !d.posted && (d.storyId === storyId || (url && (d.source?.url === url || d.source?.pubUrl === url))));
  if (existing) return publicDraft(existing);
  const story = {
    id: storyId,
    title: title || url,
    url: url || String(item.url || '').slice(0, 800),
    pubUrl: String(item.pubUrl || url).slice(0, 800),
    src: String(item.src || '').slice(0, 80),
    summary: String(item.summary || item.title || '').slice(0, 800),
    image: String(item.image || '').slice(0, 800),
    images: Array.isArray(item.images) ? item.images.filter(u => typeof u === 'string' && !isJunkImageUrl(u)).slice(0, 4) : [],
    ts: Number(item.ts) || Date.now(),
    kind: item.kind === 'x' || String(item.src || '').startsWith('@') ? 'x' : (item.kind === 'trend' ? 'trend' : 'news'),
  };
  const draft = newDraft(story, story.kind === 'x' ? 'x' : 'news');
  state.drafts.unshift(draft);
  save();
  kick(draft);
  return publicDraft(draft);
}

export async function createFromX({ url }) {
  let item = XSheet.find(url);
  if (!item) { await XSheet.ensure(); item = XSheet.find(url); }
  if (!item) throw bad('That post is not on the X 4 Hours or X 36 Hours sheet.', 404);
  const existing = state.drafts.find(d => d.source?.url === item.url && !d.posted);
  if (existing) return publicDraft(existing);
  const story = {
    id: sid(item.url), title: item.title, url: item.url, pubUrl: item.url, src: item.account,
    summary: item.title, image: '', images: [], ts: Date.now(), kind: 'x',
    dateText: item.dateText, account: item.account, rank: item.rank,
  };
  const draft = newDraft(story, item.which || 'x36');
  state.drafts.unshift(draft);
  save();
  kick(draft);
  return publicDraft(draft);
}

export function createFromLink({ url, text }) {
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { throw bad('Paste a full http or https link.'); }
  if (!/^https?:$/.test(parsed.protocol)) throw bad('Paste a full http or https link.');
  const href = parsed.href.slice(0, 800);
  const notes = String(text || '').slice(0, 20000);
  const existing = state.drafts.find(d => d.source?.url === href && !d.posted);
  if (existing) return { draft: publicDraft(existing), story: publicStory(state.stories.find(s => s.id === existing.storyId) || { id: existing.storyId, title: existing.source.title, url: href, origin: 'link', added: existing.created, ts: existing.created }) };
  const story = {
    id: sid(href), origin: 'link', kind: 'news', title: 'Reading link…', url: href, pubUrl: href,
    src: hostOf(href), summary: notes.slice(0, 400), image: '', images: [],
    ts: Date.now(), added: Date.now(), tag: 'link', who: '', score: 7, notes,
  };
  state.stories.unshift(story);
  const draft = newDraft(story, 'link');
  draft.notes = notes;
  state.drafts.unshift(draft);
  save();
  kick(draft);
  return { draft: publicDraft(draft), story: publicStory(story) };
}

const HQ_MAKER_IDS = new Set(['collinhq', 'claytonhq', 'treyhq']);
const HQ_MAKER_MODES = new Set(['dt', 'cr', 'tp']);

function packMakerSrc(src) {
  const u = String(src || '').slice(0, 900000);
  if (!u || u.startsWith('blob:')) return '';
  if (u.startsWith('data:image/') || u.startsWith('/') || /^https?:/i.test(u)) return u;
  return '';
}

function packMakerPhoto(p) {
  if (!p || typeof p !== 'object') return null;
  const src = packMakerSrc(p.src);
  if (!src) return null;
  const photo = {
    kind: p.kind === 'video' ? 'video' : 'image',
    src,
    fullPhoto: p.fullPhoto === true,
  };
  if (p.crop && typeof p.crop === 'object') {
    photo.crop = {
      zoom: Number(p.crop.zoom) || 1,
      fx: Number(p.crop.fx) || 0,
      fy: Number(p.crop.fy) || 0,
      ax: Number(p.crop.ax) || 0,
      ay: Number(p.crop.ay) || 0,
    };
  }
  if (photo.kind === 'video') {
    photo.muted = !!p.muted;
    if (typeof p.trimStart === 'number' && Number.isFinite(p.trimStart)) photo.trimStart = p.trimStart;
    if (typeof p.trimEnd === 'number' && Number.isFinite(p.trimEnd)) photo.trimEnd = p.trimEnd;
  }
  return photo;
}

function packMakerState(s) {
  if (!s || typeof s !== 'object') return null;
  const photos = (Array.isArray(s.photos) ? s.photos : []).slice(0, 4).map(packMakerPhoto).filter(Boolean);
  const insetItems = (Array.isArray(s.inset?.items) ? s.inset.items : []).slice(0, 4).map(item => {
    const photo = packMakerPhoto(item?.photo && typeof item.photo === 'object' ? { ...item, ...item.photo } : item);
    if (!photo) return null;
    return {
      ...photo,
      frame: typeof item?.frame === 'string' ? item.frame.slice(0, 12) : '4:5',
      size: Number.isFinite(Number(item?.size)) ? Number(item.size) : 34,
      cx: Number.isFinite(Number(item?.cx)) ? Number(item.cx) : 0.5,
      cy: Number.isFinite(Number(item?.cy)) ? Number(item.cy) : 0.5,
    };
  }).filter(Boolean);
  const state = {
    type: 'exx-maker-sync:v1',
    text: String(s.text || '').slice(0, 400),
    aspect: s.aspect === '1:1' ? '1:1' : '4:5',
    photos,
    inset: { enabled: !!(s.inset?.enabled && insetItems.length), items: insetItems },
  };
  return JSON.stringify(state).length <= 1800000 ? state : { ...state, photos: photos.map(p => p.src.startsWith('data:') ? { ...p, src: '' } : p).filter(p => p.src) };
}

function packGraphic(g) {
  if (!g || typeof g !== 'object') return null;
  const zoom = n => Math.min(400, Math.max(50, Number(n) || 100));
  const packed = {
    layout: ['auto', 'single', 'split', 'triple', 'quad', 'breaking'].includes(g.layout) ? g.layout : 'auto',
    autoFit: g.autoFit !== false,
    headlineSize: Math.min(130, Math.max(40, Number(g.headlineSize) || 105)),
    watermark: g.watermark !== false,
    custom: !!g.custom,
    active: Math.max(0, Number(g.active) || 0),
    thumb: String(g.thumb || '').startsWith('data:image/') ? String(g.thumb).slice(0, 80000) : '',
    preview: String(g.preview || '').startsWith('data:image/') ? String(g.preview).slice(0, 900000) : '',
    photos: (Array.isArray(g.photos) ? g.photos : []).slice(0, 4).map(p => ({
      url: String(p?.url || '').slice(0, 500000),
      zoom: zoom(p?.zoom),
      panX: Number(p?.panX) || 0,
      panY: Number(p?.panY) || 0,
    })).filter(p => /^https?:/i.test(p.url) || p.url.startsWith('data:image/')),
  };
  const maker = String(g.maker || '');
  if (HQ_MAKER_IDS.has(maker)) packed.maker = maker;
  const makerMode = String(g.makerMode || '');
  if (HQ_MAKER_MODES.has(makerMode)) packed.makerMode = makerMode;
  const makerState = packMakerState(g.makerState);
  if (makerState) packed.makerState = makerState;
  return packed;
}

export function updateDraft(id, patch) {
  const d = must(id);
  if (patch.headline != null) d.headline = cleanUserText(String(patch.headline)).slice(0, 400);
  if (patch.body != null) d.body = cleanUserText(String(patch.body)).slice(0, 8000);
  d.words = countWords([d.headline, d.body].filter(Boolean).join('\n\n'));
  if (patch.headline != null || patch.body != null) d.copyLocked = true;
  if (patch.scheduleAt != null) d.scheduleAt = String(patch.scheduleAt || '').slice(0, 40);
  if (patch.scheduleNote != null) d.scheduleNote = String(patch.scheduleNote || '').slice(0, 300);
  if (Array.isArray(patch.picked)) d.picked = patch.picked.map(x => String(x)).slice(0, 8);
  if (patch.graphic) d.graphic = packGraphic(patch.graphic);
  if (d.status === 'error' && d.body && d.headline) d.status = 'ready';
  d.updated = Date.now();
  save();
  return publicDraft(d);
}

export function regenerate(id) {
  const d = must(id);
  if (d.posted) throw bad('Unpost this draft before regenerating.');
  kick(d);
  return publicDraft(d);
}

export async function addSource(id, { url, text }) {
  const d = must(id);
  const href = String(url || '').trim();
  const notes = String(text || '').slice(0, 20000);
  if (href) {
    let parsed;
    try { parsed = new URL(href); } catch { return { draft: publicDraft(d), message: 'That source could not be read.' }; }
    if (!/^https?:$/.test(parsed.protocol)) return { draft: publicDraft(d), message: 'That source could not be read.' };
    const page = await articleMeta(parsed.href, { fresh: true, title: d.headline || d.source.title, src: d.source.src }).catch(() => null);
    const readable = page && (textChars(page) >= 200 || (page.paragraphs || []).length >= 2);
    if (!readable && notes.trim().length < 80) {
      d.sources.push({ url: parsed.href, title: parsed.href, src: hostOf(parsed.href), added: Date.now(), failed: true });
      d.updated = Date.now();
      save();
      return { draft: publicDraft(d), message: 'That source could not be read.' };
    }
    d.sources.push({ url: parsed.href, title: page?.title || parsed.href, src: hostOf(parsed.href), added: Date.now() });
    if (readable) d.extra = ((d.extra || '') + '\n\n' + page.paragraphs.join('\n\n')).slice(0, 16000);
    if (notes.trim()) d.extra = ((d.extra || '') + '\n\n' + notes).slice(0, 16000);
    applyImages(d, page || {});
  } else if (notes.trim().length >= 80) {
    d.sources.push({ url: '', title: 'Pasted text', src: 'Notes', added: Date.now() });
    d.notes = ((d.notes || '') + '\n' + notes).slice(0, 20000);
    d.extra = ((d.extra || '') + '\n\n' + notes).slice(0, 16000);
  } else {
    return { draft: publicDraft(d), message: 'That source could not be read.' };
  }
  d.updated = Date.now();
  save();
  kick(d);
  return { draft: publicDraft(d), message: '' };
}

export function addImage(id, dataUrl) {
  const d = must(id);
  const url = String(dataUrl || '');
  if (!/^data:image\/(jpeg|png|webp);base64,/i.test(url) || url.length > 900000) throw bad('Use a JPG, PNG, or WEBP under about 600 KB.');
  if (d.images.length >= 8) throw bad('A draft can hold 8 photos.');
  const img = { id: 'up' + Date.now().toString(36), url };
  d.images.push(img);
  d.picked = [...(d.picked || []), img.id].slice(0, 4);
  d.updated = Date.now();
  save();
  return publicDraft(d);
}

export function removeImage(id, imageId) {
  const d = must(id);
  const img = (d.images || []).find(i => i.id === imageId);
  if (!img) throw bad('Photo not found', 404);
  d.images = d.images.filter(i => i.id !== imageId);
  d.picked = (d.picked || []).filter(x => x !== imageId);
  d.removedImages = [...new Set([...(d.removedImages || []), img.url].filter(Boolean))].slice(-24);
  if (d.graphic?.photos) d.graphic.photos = d.graphic.photos.filter(p => p.url !== img.url);
  if (d.graphic && !d.graphic.photos?.length && !d.images.length) d.graphic.thumb = d.graphic.custom ? d.graphic.thumb : '';
  d.updated = Date.now();
  save();
  return publicDraft(d);
}

export function removeDraft(id) {
  const i = state.drafts.findIndex(d => d.id === id);
  if (i < 0) throw bad('Draft not found', 404);
  state.drafts.splice(i, 1);
  Bot.dropToken(id);
  Bot.cancelWait(id);
  rebuildMarks();
  save();
  return { ok: true, siteMarks: publicMarks() };
}

// Pages the desk posts to. Colors live in the client (dark / light).
const KNOWN = { APN: 'American Patriot News', TP: 'Trending Politics', CR: 'CR', CK: 'Clayton Keirns' };
const ALIAS = { 'american patriot news': 'APN', 'trending politics': 'TP', 'clayton keirns': 'CK' };
const ACCOUNT_ORDER = ['APN', 'TP', 'CR', 'CK'];
const MARK_KEEP_MS = 14 * 864e5;

export function normUrl(u) {
  const raw = String(u || '').trim();
  if (!raw) return '';
  try {
    const x = new URL(raw);
    if (!/^https?:$/i.test(x.protocol)) return '';
    let host = x.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'twitter.com' || host === 'mobile.twitter.com' || host === 'mobile.x.com') host = 'x.com';
    const pathName = x.pathname.replace(/\/+$/, '');
    const dropQuery = host === 'x.com';
    const params = dropQuery ? [] : [...x.searchParams.entries()].filter(([k]) => !/^(utm_|fbclid$|gclid$|mc_|igshid$|si$|s$|t$|ref_src$|ref_url$)/i.test(k));
    params.sort((a, b) => (a[0] === b[0] ? String(a[1]).localeCompare(String(b[1])) : a[0].localeCompare(b[0])));
    const q = params.length ? '?' + params.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '';
    return host + pathName + q;
  } catch { return ''; }
}

function cleanLabel(s) {
  return String(s || '').replace(/[\u0000-\u001f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

function siteFrom(raw, hint = {}) {
  if (raw && typeof raw === 'object') {
    if (raw.custom && raw.label) return siteFrom(raw.label, { forceCustom: true });
    return siteFrom(raw.label || raw.name || raw.id || '', hint);
  }
  const text = cleanLabel(String(raw || '').replace(/^other:/i, ''));
  if (!text) return null;
  const up = text.toUpperCase();
  if (!hint.forceCustom && KNOWN[up]) return { id: up, label: up, name: KNOWN[up], custom: false };
  const alias = ALIAS[text.toLowerCase()];
  if (!hint.forceCustom && alias) return { id: alias, label: alias, name: KNOWN[alias], custom: false };
  return { id: 'other:' + text.toLowerCase(), label: text, name: text, custom: true };
}

function packPosted(sites, at) {
  const list = [];
  for (const raw of Array.isArray(sites) ? sites : []) {
    const site = siteFrom(raw);
    if (!site || list.some(s => s.id === site.id)) continue;
    list.push({ ...site, at: Number(raw?.at) || Number(at) || Date.now() });
  }
  if (!list.length) return null;
  const when = Number(at) || list[0].at || Date.now();
  const known = ACCOUNT_ORDER.filter(a => list.some(s => s.id === a));
  return {
    at: when,
    account: (list.find(s => !s.custom) || list[0]).label,
    accounts: known,
    postedAccounts: list.map(s => s.label),
    postedSites: list,
  };
}

function normalizePosted(p) {
  if (!p || typeof p !== 'object') return null;
  const seeds = [];
  if (Array.isArray(p.postedSites)) seeds.push(...p.postedSites);
  if (Array.isArray(p.postedAccounts)) seeds.push(...p.postedAccounts.map(label => ({ label })));
  if (Array.isArray(p.accounts)) seeds.push(...p.accounts);
  if (p.account) seeds.push(p.account);
  return packPosted(seeds, p.at);
}

function markKeys(d) {
  const keys = [];
  if (d.storyId) keys.push('id:' + String(d.storyId).slice(0, 80));
  const urls = [d.source?.url, d.source?.pubUrl, ...(d.sources || []).map(s => s.url)];
  for (const u of urls) {
    const n = normUrl(u);
    if (n) keys.push('url:' + n.slice(0, 400));
  }
  return [...new Set(keys)];
}

function rebuildMarks() {
  const next = {};
  const now = Date.now();
  for (const d of state.drafts) {
    if (!d.posted?.postedSites?.length) continue;
    if (now - (d.posted.at || 0) > MARK_KEEP_MS) continue;
    const rec = {
      draftId: d.id,
      title: String(d.headline || d.source?.title || '').slice(0, 180),
      at: d.posted.at,
      postedAccounts: d.posted.postedAccounts,
      postedSites: d.posted.postedSites,
    };
    for (const k of markKeys(d)) {
      const prev = next[k];
      if (!prev) { next[k] = rec; continue; }
      const map = new Map();
      for (const s of [...prev.postedSites, ...rec.postedSites]) map.set(s.id, s);
      const postedSites = [...map.values()];
      next[k] = {
        ...rec,
        at: Math.max(prev.at || 0, rec.at || 0),
        postedSites,
        postedAccounts: postedSites.map(s => s.label),
      };
    }
  }
  state.siteMarks = next;
}

function publicMarks() {
  const out = {};
  for (const [k, v] of Object.entries(state.siteMarks || {})) {
    if (!v?.postedSites?.length) continue;
    out[k] = {
      draftId: String(v.draftId || '').slice(0, 40),
      title: String(v.title || '').slice(0, 180),
      at: Number(v.at) || 0,
      postedAccounts: v.postedSites.map(s => s.label),
      postedSites: v.postedSites,
    };
  }
  return out;
}

function sitesFromBody(body) {
  const out = [];
  const push = raw => {
    const site = siteFrom(raw);
    if (site && !out.some(s => s.id === site.id)) out.push(site);
  };
  if (Array.isArray(body.accounts)) body.accounts.forEach(push);
  if (Array.isArray(body.postedSites)) body.postedSites.forEach(push);
  if (body.account) push(body.account);
  if (body.site) push(body.site);
  return out;
}

function postedResult(d, extra = {}) {
  return { draft: publicDraft(d), siteMarks: publicMarks(), stories: visibleStories().map(publicStory), already: false, alreadySites: [], ...extra };
}

export function setPosted(id, body = {}) {
  const d = must(id);
  if (body.posted === false || body.op === 'unpost') {
    const current = normalizePosted(d.posted);
    if (body.account && current) {
      const drop = siteFrom(body.account);
      const left = current.postedSites.filter(s => s.id !== drop?.id);
      d.posted = left.length ? packPosted(left, current.at) : null;
    } else d.posted = null;
    d.updated = Date.now();
    rebuildMarks();
    save();
    return postedResult(d);
  }
  const incoming = sitesFromBody(body);
  if (!incoming.length) throw bad('Choose APN, TP, CR, CK, or type a site name.');
  const current = normalizePosted(d.posted);
  const have = new Set((current?.postedSites || []).map(s => s.id));
  for (const k of markKeys(d)) for (const s of state.siteMarks[k]?.postedSites || []) if (s?.id) have.add(s.id);
  const alreadySites = incoming.filter(s => have.has(s.id)).map(s => s.label);
  const added = incoming.filter(s => !have.has(s.id)).map(s => ({ ...s, at: Date.now() }));
  if (!added.length) {
    d.posted = current;
    rebuildMarks();
    save();
    return postedResult(d, { already: true, alreadySites });
  }
  const postedSites = [...(current?.postedSites || []), ...added];
  d.posted = packPosted(postedSites, current?.at || Date.now());
  d.updated = Date.now();
  rebuildMarks();
  save();
  return postedResult(d, { alreadySites, added: added.map(s => s.label) });
}

export function restore({ drafts } = {}) {
  let n = 0;
  for (const raw of (Array.isArray(drafts) ? drafts : []).slice(0, 40)) {
    if (!raw?.id || state.drafts.some(d => d.id === raw.id)) continue;
    const source = raw.source || {};
    if (!source.title && !source.url) continue;
    const d = {
      ...newDraft({ ...source, id: raw.storyId || sid(source.url || raw.id), notes: '' }, raw.origin || 'facebook'),
      id: String(raw.id).slice(0, 40),
      storyId: String(raw.storyId || sid(source.url || raw.id)).slice(0, 40),
      headline: cleanUserText(raw.headline || '').slice(0, 400),
      body: cleanUserText(raw.body || '').slice(0, 8000),
      status: raw.body ? 'ready' : 'error',
      error: raw.body ? '' : 'Restored without a write-up. Regenerate if you still want one.',
      images: Array.isArray(raw.images) ? raw.images.filter(i => i?.url && (/^https?:/i.test(i.url) || String(i.url).startsWith('data:image/'))).slice(0, 8) : [],
      removedImages: Array.isArray(raw.removedImages) ? raw.removedImages.map(String).slice(0, 24) : [],
      picked: Array.isArray(raw.picked) ? raw.picked.map(String).slice(0, 4) : [],
      graphic: packGraphic(raw.graphic),
      scheduleAt: String(raw.scheduleAt || '').slice(0, 40),
      scheduleNote: String(raw.scheduleNote || '').slice(0, 300),
      posted: normalizePosted(raw.posted),
      sources: Array.isArray(raw.sources) ? raw.sources.slice(0, 8) : [],
      created: Number(raw.created) || Date.now(),
      updated: Date.now(),
    };
    d.words = countWords([d.headline, d.body].filter(Boolean).join('\n\n'));
    state.drafts.push(d);
    n++;
  }
  if (n) {
    rebuildMarks();
    save();
  }
  return snapshot();
}
