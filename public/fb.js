// American Patriot News drafts, Facebook column, and the sheet-backed X lists.
import { api, toast, postedBtn, paintAllPosted, POSTED_ACCOUNTS } from './app.js';

const qs = s => document.querySelector(s);
const S = { stories: [], drafts: [], siteMarks: {}, sheet: null, fb: null, q: '' };
const PAGES = [
  { id: 'APN', label: 'APN', name: 'American Patriot News' },
  { id: 'TP', label: 'TP', name: 'Trending Politics' },
  { id: 'CR', label: 'CR', name: 'CR' },
  { id: 'CK', label: 'CK', name: 'Clayton Keirns' },
];
const TAGS = { hero: 'Hero', villain: 'Villain', numbers: 'Numbers', faith: 'Faith', justice: 'Justice', culture: 'Culture', heroics: 'Human interest', link: 'Link' };
const LS = 'exx-fb-drafts-v1';
const RED = '#d92323';

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 60 * 36 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
const wordsOf = (headline, body) => [headline, body].filter(Boolean).join('\n').trim().split(/\s+/).filter(Boolean).length;
const rangeOf = n => !n ? '' : n < 150 ? 'Under target' : n > 300 ? 'Over target' : 'In range';
const rangeCls = n => !n ? '' : n < 150 ? 'under' : n > 300 ? 'over' : 'in';
const imgSrc = u => u?.startsWith('data:') ? u : '/api/img?u=' + encodeURIComponent(u || '');
const matchQ = text => { const q = (window.__exx?.q || S.q || '').trim().toLowerCase(); return !q || String(text || '').toLowerCase().includes(q); };

function normUrl(u) {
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
function sitesOf(d) {
  const p = d?.posted;
  if (!p) return [];
  if (Array.isArray(p.postedSites) && p.postedSites.length) return p.postedSites;
  const labels = [];
  const add = a => { const t = String(a || '').trim(); if (t && !labels.includes(t)) labels.push(t); };
  if (Array.isArray(p.accounts)) p.accounts.forEach(add);
  if (Array.isArray(p.postedAccounts)) p.postedAccounts.forEach(add);
  add(p.account);
  return labels.map(label => {
    const known = PAGES.some(a => a.id === label);
    return { id: known ? label : 'other:' + label.toLowerCase(), label, name: label, custom: !known };
  });
}
function siteBadge(s) {
  const known = PAGES.some(a => a.id === s.id);
  return h('span', { class: 'site-badge site-' + (known ? s.id : 'other'), title: s.name || s.label || s.id }, '✓ ' + (s.label || s.id));
}
function badgeRow(sites, extra) {
  if (!sites?.length) return null;
  return h('div', { class: 'site-badges' + (extra ? ' ' + extra : '') }, ...sites.map(siteBadge));
}
function sitesFor(id, ...urls) {
  const map = new Map();
  const take = rec => { for (const s of rec?.postedSites || []) if (s?.id) map.set(s.id, s); };
  if (id && S.siteMarks?.['id:' + id]) take(S.siteMarks['id:' + id]);
  for (const u of urls) {
    const n = normUrl(u);
    if (n && S.siteMarks?.['url:' + n]) take(S.siteMarks['url:' + n]);
  }
  for (const d of S.drafts) {
    const sites = sitesOf(d);
    if (!sites.length) continue;
    const idHit = id && d.storyId === id;
    const urlsD = [d.source?.url, d.source?.pubUrl, ...(d.sources || []).map(s => s.url)];
    const urlHit = urls.some(u => { const n = normUrl(u); return n && urlsD.some(x => normUrl(x) === n); });
    if (idHit || urlHit) sites.forEach(s => map.set(s.id, s));
  }
  return [...map.values()];
}
function applyPosted(r) {
  if (r?.draft) {
    const i = S.drafts.findIndex(x => x.id === r.draft.id);
    if (i >= 0) S.drafts[i] = r.draft; else S.drafts.unshift(r.draft);
  }
  if (r?.siteMarks) S.siteMarks = r.siteMarks;
  if (Array.isArray(r?.stories)) S.stories = r.stories;
  writeLocal();
  renderDrafts();
  renderPostedBtn();
  renderStories();
  if (S.sheet) renderSheet();
  if (qs('#postedPanel') && !qs('#postedPanel').hidden) renderPostedPanel();
}

function readLocal() { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch { return null; } }
function writeLocal() {
  try {
    const drafts = S.drafts.map(d => ({
      ...d,
      graphic: d.graphic ? { ...d.graphic, thumb: (d.graphic.thumb || '').length > 60000 ? '' : d.graphic.thumb, photos: (d.graphic.photos || []).filter(p => p.url && !String(p.url).startsWith('data:')) } : null,
      images: (d.images || []).filter(i => i.url && !String(i.url).startsWith('data:')),
    }));
    localStorage.setItem(LS, JSON.stringify({ drafts, siteMarks: S.siteMarks || {} }));
  } catch { /* private mode or quota */ }
}

function mergeDrafts(list) {
  const prev = new Map(S.drafts.map(d => [d.id, d]));
  S.drafts = (list || []).map(n => {
    const old = prev.get(n.id);
    const card = document.querySelector(`[data-draft="${CSS.escape(n.id)}"]`);
    if (old && card?.dataset.dirty === '1') {
      n.headline = old.headline; n.body = old.body; n.scheduleAt = old.scheduleAt; n.scheduleNote = old.scheduleNote;
    }
    return n;
  });
}

async function loadFb() {
  const data = await api('/api/fb');
  S.fb = data;
  S.stories = data.stories || [];
  mergeDrafts(data.drafts || []);
  const prevMarks = JSON.stringify(S.siteMarks || {});
  S.siteMarks = data.siteMarks || {};
  writeLocal();
  renderStories();
  renderDrafts();
  renderPostedBtn();
  if (S.sheet && JSON.stringify(S.siteMarks || {}) !== prevMarks) renderSheet();
  if (qs('#postedPanel') && !qs('#postedPanel').hidden) renderPostedPanel();
  armPoll();
}
async function loadSheet() {
  S.sheet = await api('/api/xsheet');
  renderSheet();
}
function armPoll() {
  clearTimeout(armPoll._t);
  const hot = S.drafts.some(d => d.status === 'generating') || S.fb?.refreshing;
  armPoll._t = setTimeout(() => { loadFb().catch(() => {}); }, hot ? 1500 : 20000);
}

function draftPostedAccounts(d) {
  const have = [];
  const add = a => { const u = String(a || '').toUpperCase(); if (POSTED_ACCOUNTS.includes(u) && !have.includes(u)) have.push(u); };
  if (Array.isArray(d?.posted?.accounts)) d.posted.accounts.forEach(add);
  if (Array.isArray(d?.posted?.postedAccounts)) d.posted.postedAccounts.forEach(add);
  add(d?.posted?.account);
  return POSTED_ACCOUNTS.filter(a => have.includes(a));
}
function postedAccountsForStory(story) {
  const have = new Set();
  for (const d of S.drafts) {
    if (!d?.posted) continue;
    const urls = [d.source?.url, d.source?.pubUrl].map(normUrl).filter(Boolean);
    const urlHit = [story.url, story.pubUrl].map(normUrl).some(u => u && urls.includes(u));
    if (d.storyId === story.id || urlHit) draftPostedAccounts(d).forEach(a => have.add(a));
  }
  return POSTED_ACCOUNTS.filter(a => have.has(a));
}
function sheetCard(item) {
  const top = item.rank <= 3;
  item.postedAccounts = postedAccountsForStory({ id: item.id, url: item.url, title: item.title });
  const custom = sitesFor(item.id, item.url).filter(s => s.custom);
  return h('article', { class: 'card x-sheet-card', 'data-id': item.id, style: { '--tone': '100 116 139' } },
    h('div', { class: 'meta' },
      h('span', { class: 'sheet-rank' + (top ? ' top' : ''), title: 'Rank ' + item.rank }, String(item.rank)),
      h('span', { class: 'pill', style: { '--c': '100 116 139' } }, item.account || 'X'),
      h('span', {}, item.dateText || ''),
      h('span', { class: 'posted-marks', hidden: true })),
    badgeRow(custom, 'card-sites'),
    h('a', { class: 'x-text', href: item.url, target: '_blank', rel: 'noreferrer' }, item.title),
    h('div', { class: 'stats', style: { marginTop: '8px' } },
      h('span', { class: 'stat', title: (item.impressions || '') + ' impressions' }, h('b', {}, item.impressionsCompact || item.impressions || '0'), ' impressions'),
      h('span', { class: 'stat', title: (item.likes || '') + ' likes' }, h('b', {}, item.likesCompact || item.likes || '0'), ' likes')),
    h('div', { class: 'links x-card-links' },
      h('a', { href: item.url, target: '_blank', rel: 'noreferrer' }, 'View on X'),
      h('button', { type: 'button', class: 'btn start-post', 'data-fb-act': 'x', 'data-url': item.url }, 'Start post'),
      postedBtn(item)));
}

function renderSheet() {
  for (const which of ['x4', 'x36']) {
    const pack = S.sheet?.[which] || { items: [], error: '' };
    const items = (pack.items || []).filter(it => matchQ(`${it.title} ${it.account} ${it.dateText}`));
    const body = qs('#b-' + which);
    const note = qs('#' + which + 'Note');
    const msg = qs('#m-' + which);
    const count = qs('#n-' + which);
    if (count) count.textContent = String((pack.items || []).length);
    if (note) note.textContent = pack.updated ? 'Updated ' + ago(pack.updated) : '';
    if (msg) msg.textContent = pack.error ? 'Last sheet read failed: ' + pack.error : '';
    if (!body) continue;
    body.replaceChildren(...(items.length ? items.map(sheetCard) : [h('div', { class: 'empty' }, S.q || window.__exx?.q ? 'No posts match your filter.' : 'No rows from the sheet yet.')]));
  }
  paintAllPosted();
}

function storyCard(s) {
  const open = S.drafts.find(d => d.storyId === s.id && !d.posted);
  s.postedAccounts = postedAccountsForStory(s);
  const custom = sitesFor(s.id, s.url, s.pubUrl).filter(site => site.custom);
  return h('article', { class: 'card', 'data-id': s.id, style: { '--tone': '21 128 61' } },
    s.image ? h('div', { class: 'pic' }, h('img', { alt: '', src: imgSrc(s.image) })) : null,
    h('div', { class: 'meta' },
      h('span', { class: 'pill', style: { '--c': '21 128 61' } }, s.src || 'Link'),
      h('span', {}, ago(s.ts || s.added)),
      s.tag ? h('span', {}, '· ' + (TAGS[s.tag] || s.tag)) : null,
      s.who ? h('span', {}, '· ' + s.who) : null,
      h('span', { class: 'posted-marks', hidden: true })),
    badgeRow(custom, 'card-sites'),
    h('div', { class: 'title' }, s.title),
    s.summary ? h('div', { class: 'sum' }, s.summary) : null,
    h('div', { class: 'links' }, h('a', { href: s.url, target: '_blank', rel: 'noreferrer' }, 'Open source')),
    h('div', { class: 'actions' },
      open
        ? h('button', { type: 'button', class: 'btn btn-strong', 'data-fb-act': 'open', 'data-id': open.id }, 'Open draft')
        : h('button', { type: 'button', class: 'btn btn-strong', 'data-fb-act': 'story', 'data-id': s.id }, 'Generate FB Post'),
      postedBtn(s)));
}

function renderStories() {
  const body = qs('#b-fb');
  if (!body) return;
  const items = S.stories.filter(s => matchQ(`${s.title} ${s.summary} ${s.src} ${s.who}`));
  qs('#n-fb').textContent = String(S.stories.length);
  const msg = qs('#m-fb');
  if (msg) msg.textContent = S.fb?.error ? S.fb.error : (S.fb?.status || '');
  body.replaceChildren(...(items.length ? items.map(storyCard) : [h('div', { class: 'empty' }, 'No Facebook stories yet. Refresh, or add one with Link.')]));
  for (const img of body.querySelectorAll('.pic img')) img.addEventListener('error', () => img.parentElement.remove());
  paintAllPosted();
}

function countRow(headline, body) {
  const n = wordsOf(headline, body);
  const label = rangeOf(n);
  return h('div', { class: 'word-row' },
    h('span', {}, h('b', { class: 'word-badge ' + rangeCls(n) }, n + (n === 1 ? ' word' : ' words')), label ? ' · ' + label : ''),
    h('span', {}, '150–300'));
}

function draftCard(d) {
  const gen = d.status === 'generating';
  const n = wordsOf(d.headline, d.body);
  const el = h('article', { class: 'draft-card', 'data-draft': d.id, 'data-status': d.status },
    h('div', { class: 'draft-top' },
      h('span', { class: 'draft-tag' }, (d.posted ? 'POSTED' : 'DRAFT') + ' · ', h('span', { class: 'draft-ago' }, ago(d.created))),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-fb-act': 'copy', 'data-id': d.id }, 'Copy')),
    gen
      ? h('div', { class: 'title' }, d.source?.title || 'Writing…')
      : h('textarea', { class: 'draft-headline', rows: '2', 'data-field': 'headline', placeholder: 'Hook headline' }, d.headline || ''),
    gen ? null : countRow(d.headline, d.body),
    gen
      ? h('div', { class: 'gen-box' },
        h('div', { class: 'gen-lines' }, h('i'), h('i'), h('i'), h('i')),
        h('div', { class: 'gen-note' }, h('span', { class: 'dots' }, h('b'), h('b'), h('b')), 'Generating write-up...'))
      : h('textarea', { class: 'draft-body', 'data-field': 'body', placeholder: 'Write-up' }, d.body || ''),
    d.error ? h('div', { class: 'note err' }, d.error) : null,
    h('div', { class: 'src-row' },
      h('textarea', { class: 'src-box', rows: '2', 'data-field': 'source', placeholder: 'Paste a link to another article about this story, or paste the article text' })),
    h('button', { type: 'button', class: 'btn btn-strong', 'data-fb-act': 'addsrc', 'data-id': d.id }, 'Add'),
    photoRow(d),
    d.graphic?.thumb ? h('button', { type: 'button', class: 'g-thumb', 'data-fb-act': 'graphic', 'data-id': d.id, title: 'Open graphic' }, h('img', { src: d.graphic.thumb, alt: 'Graphic' })) : null,
    h('div', { class: 'sched-row' },
      h('input', { class: 'draft-note', type: 'datetime-local', 'data-field': 'scheduleAt', value: d.scheduleAt || '' }),
      h('input', { class: 'draft-note', type: 'text', 'data-field': 'scheduleNote', value: d.scheduleNote || '', placeholder: 'Schedule note' })),
    h('div', { class: 'draft-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-fb-act': 'save', 'data-id': d.id }, 'Save edits'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-fb-act': 'regen', 'data-id': d.id, disabled: gen }, 'Regenerate'),
      h('button', { type: 'button', class: 'btn btn-posted', 'data-fb-act': 'posted', 'data-id': d.id }, 'Posted'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-fb-act': 'graphic', 'data-id': d.id }, 'Graphic'),
      h('button', { type: 'button', class: 'btn btn-delete', 'data-fb-act': 'delete', 'data-id': d.id }, 'Delete')),
    h('div', { class: 'src-line' }, 'Sources: ', ...(d.sources || []).map((s, i) => h('span', {}, i ? ' · ' : '', s.url ? h('a', { href: s.url, target: '_blank', rel: 'noreferrer' }, s.src || s.title || s.url) : (s.title || 'Note')))),
    d.source?.url && !(d.sources || []).some(s => s.url === d.source.url) ? h('div', { class: 'src-line' }, 'Original: ', h('a', { href: d.source.url, target: '_blank', rel: 'noreferrer' }, d.source.src || d.source.url)) : null);
  if (!gen) el.querySelector('.word-row') || el.insertBefore(countRow(d.headline, d.body), el.querySelector('.draft-body'));
  return el;
}

function photoRow(d) {
  const row = h('div', { class: 'thumb-row' });
  for (const im of d.images || []) {
    const on = (d.picked || []).includes(im.id);
    const b = h('button', { type: 'button', class: on ? 'on' : '', 'data-fb-act': 'pick', 'data-id': d.id, 'data-img': im.id, title: 'Use in the graphic' }, h('img', { src: imgSrc(im.url), alt: '' }));
    b.querySelector('img').addEventListener('error', () => b.remove());
    row.append(b);
  }
  const file = h('input', { type: 'file', accept: 'image/*', 'data-field': 'file', 'aria-label': 'Attach a photo' });
  row.append(file);
  return row;
}

function paintCount(card) {
  const head = card.querySelector('.draft-headline')?.value || '';
  const body = card.querySelector('.draft-body')?.value || '';
  const n = wordsOf(head, body);
  let row = card.querySelector('.word-row');
  if (!row) return;
  row.replaceWith(countRow(head, body));
}

function renderDrafts() {
  const grid = qs('#b-drafts');
  if (!grid) return;
  const active = S.drafts.filter(d => !d.posted).sort((a, b) => (b.created || 0) - (a.created || 0));
  qs('#n-drafts').textContent = String(active.length);
  const note = qs('#draftNote');
  if (note) note.textContent = active.some(d => d.status === 'generating') ? 'Writing…' : (active.length ? '' : 'Generate a post from Facebook Posts, an X card, or Link.');
  if (!active.length) { grid.replaceChildren(h('div', { class: 'empty' }, 'No drafts yet.')); return; }
  grid.querySelector('.empty')?.remove();
  for (const d of active) {
    const el = grid.querySelector(`[data-draft="${CSS.escape(d.id)}"]`);
    const focused = el && el.contains(document.activeElement);
    if (!el) grid.append(draftCard(d));
    else if (el.dataset.status !== d.status && !focused) el.replaceWith(draftCard(d));
    else if (!focused && el.dataset.status === 'ready' && d.status === 'ready') {
      const agoEl = el.querySelector('.draft-ago');
      if (agoEl) agoEl.textContent = ago(d.created);
    }
  }
  for (const el of [...grid.querySelectorAll('[data-draft]')]) if (!active.some(d => d.id === el.dataset.draft)) el.remove();
  for (const d of active) {
    const el = grid.querySelector(`[data-draft="${CSS.escape(d.id)}"]`);
    if (el) grid.appendChild(el);
  }
}

function renderPostedBtn() {
  const n = S.drafts.filter(d => d.posted).length;
  const b = qs('#postedBtn');
  if (b) b.textContent = 'Posted (' + n + ')';
}

function draftById(id) { return S.drafts.find(d => d.id === id); }
function fields(card, d) {
  const g = name => card.querySelector(`[data-field="${name}"]`);
  return {
    headline: g('headline')?.value ?? d.headline,
    body: g('body')?.value ?? d.body,
    scheduleAt: g('scheduleAt')?.value ?? d.scheduleAt,
    scheduleNote: g('scheduleNote')?.value ?? d.scheduleNote,
  };
}

async function saveDraft(id) {
  const d = draftById(id); if (!d) return;
  const card = document.querySelector(`[data-draft="${CSS.escape(id)}"]`);
  const patch = card ? fields(card, d) : { headline: d.headline, body: d.body, scheduleAt: d.scheduleAt, scheduleNote: d.scheduleNote };
  Object.assign(d, patch);
  const r = await api('/api/fb/drafts/save', { method: 'POST', body: { id, ...patch, picked: d.picked, graphic: d.graphic ? { ...d.graphic, thumb: d.graphic.thumb || '' } : null } });
  Object.assign(d, r.draft);
  if (card) card.dataset.dirty = '';
  writeLocal();
  toast('Edits saved');
  renderDrafts();
}

async function startX(url, btn) {
  btn.disabled = true;
  try {
    const r = await api('/api/fb/from-x', { method: 'POST', body: { url } });
    upsert(r.draft);
    toast('Draft started');
    scrollDraft(r.draft.id);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
}
async function startStory(id, btn) {
  btn.disabled = true;
  try {
    const r = await api('/api/fb/from-story', { method: 'POST', body: { id } });
    upsert(r.draft);
    S.stories = S.stories.filter(s => s.id !== id);
    renderStories();
    toast('Moved to Post Drafts');
    scrollDraft(r.draft.id);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
}
function upsert(d) {
  const i = S.drafts.findIndex(x => x.id === d.id);
  if (i >= 0) S.drafts[i] = d; else S.drafts.unshift(d);
  writeLocal();
  renderDrafts();
  armPoll();
}
function scrollDraft(id) {
  qs('#postDrafts')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => document.querySelector(`[data-draft="${CSS.escape(id)}"]`)?.querySelector('.draft-body, .gen-box')?.scrollIntoView({ block: 'nearest' }), 250);
}

async function copyDraft(id, btn) {
  const card = document.querySelector(`[data-draft="${CSS.escape(id)}"]`);
  const d = draftById(id);
  const f = card ? fields(card, d) : d;
  const text = [f.headline, f.body].filter(Boolean).join('\n\n');
  await navigator.clipboard.writeText(text);
  const old = btn.textContent;
  btn.textContent = 'Copied';
  btn.classList.add('copied');
  setTimeout(() => { btn.textContent = old; btn.classList.remove('copied'); }, 1200);
}

function openPosted(d) {
  if (!d) return;
  document.querySelectorAll('#acctDlg').forEach(el => el.remove());
  let current = d;
  const note = h('p', { class: 'acct-already', role: 'status' });
  const currentRow = h('div', { class: 'site-badges acct-current' });
  const buttons = PAGES.map(p => h('button', {
    type: 'button', class: 'btn acct-btn acct-' + p.id, 'data-acct': p.id, 'data-name': p.name, 'aria-pressed': 'false', title: p.name,
  }, p.label));
  const other = h('input', { class: 'acct-other-input', type: 'text', maxlength: '40', placeholder: 'Page or site name', 'aria-label': 'Other site or page' });
  const addBtn = h('button', { type: 'button', class: 'btn btn-strong', 'data-add': '1' }, 'Add');
  const unpostBtn = h('button', { type: 'button', class: 'btn btn-ghost', 'data-do': 'unpost' }, 'Unpost');
  const confirm = h('div', { class: 'unpost-confirm', hidden: true },
    h('p', {}, 'Return this post to Post Drafts and clear its site markers?'),
    h('div', { class: 'unpost-actions' },
      h('button', { type: 'button', class: 'btn btn-delete', 'data-do': 'unpost-yes' }, 'Unpost'),
      h('button', { type: 'button', class: 'btn btn-ghost', 'data-do': 'unpost-no' }, 'Cancel')));
  const preview = h('pre', { class: 'pub-text acct-preview' });
  const dlg = h('dialog', { id: 'acctDlg', class: 'dlg acct-dlg', 'aria-labelledby': 'acctTitle' },
    h('div', { class: 'dlg-inner' },
      h('h3', { id: 'acctTitle' }, 'Which account posted this?'),
      h('p', { class: 'muted small acct-lead' }, 'APN is American Patriot News, TP is Trending Politics, and CK is Clayton Keirns. A check means that page already has this post.'),
      h('p', { class: 'acct-story' }),
      h('div', { class: 'acct-row' }, ...buttons),
      note,
      currentRow,
      h('label', { class: 'acct-other-label small', for: 'acctOther' }, 'Other site/page'),
      h('div', { class: 'acct-other' }, other, addBtn),
      preview,
      d.source?.url ? h('a', { href: d.source.url, target: '_blank', rel: 'noreferrer' }, 'Open source') : null,
      h('div', { class: 'dlg-actions acct-actions' },
        unpostBtn,
        h('button', { type: 'button', class: 'btn btn-delete', 'data-do': 'delete' }, 'Delete'),
        h('button', { type: 'button', class: 'btn btn-strong', 'data-do': 'close' }, 'Done')),
      confirm));
  other.id = 'acctOther';

  function popupSites() {
    const map = new Map();
    for (const s of sitesFor(current.storyId, current.source?.url, current.source?.pubUrl, ...(current.sources || []).map(s => s.url))) map.set(s.id, s);
    for (const s of sitesOf(current)) map.set(s.id, s);
    return [...map.values()];
  }

  function paint() {
    const sites = popupSites();
    dlg.querySelector('.acct-story').textContent = current.headline || current.source?.title || '';
    for (const b of buttons) {
      const on = sites.some(s => s.id === b.dataset.acct);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.title = on ? 'Already posted to ' + b.dataset.name : b.dataset.name;
      b.textContent = (on ? '✓ ' : '') + b.dataset.acct;
    }
    currentRow.replaceChildren(...(sites.length ? sites.map(siteBadge) : [h('span', { class: 'muted small' }, 'Not posted to a page yet.')]));
    const text = [current.headline, current.body].filter(Boolean).join('\n\n');
    preview.hidden = !text;
    preview.textContent = text;
    unpostBtn.hidden = !sites.length;
    if (!sites.length) confirm.hidden = true;
  }

  function say(text, acct) {
    note.textContent = text;
    note.className = 'acct-already' + (acct ? ' acct-' + acct : '');
  }

  async function addSite(payload) {
    const known = payload.account || '';
    const custom = String(payload.site || '').trim();
    const label = known || custom;
    const sites = popupSites();
    const dup = known
      ? sites.some(s => s.id === known)
      : sites.some(s => s.label.toLowerCase() === custom.toLowerCase() || s.id === 'other:' + custom.toLowerCase());
    if (!label) { say('Type a site or page name.'); return; }
    if (dup) { say('Already posted to ' + label + '.', known); return; }
    buttons.forEach(b => { b.disabled = true; });
    addBtn.disabled = true;
    try {
      const r = await api('/api/fb/drafts/posted', { method: 'POST', body: { id: current.id, posted: true, ...payload } });
      if (r.draft) current = r.draft;
      applyPosted(r);
      const shown = (r.added && r.added[0]) || (r.alreadySites && r.alreadySites[0]) || label;
      say(r.already ? 'Already posted to ' + shown + '.' : 'Marked posted to ' + shown + '.', known || (PAGES.some(p => p.id === shown) ? shown : ''));
      if (!r.already && payload.site) other.value = '';
      paint();
      loadFb().catch(() => {});
    } catch (e) {
      say(e.message || 'Could not save.');
    } finally {
      buttons.forEach(b => { b.disabled = false; });
      addBtn.disabled = false;
    }
  }

  dlg.addEventListener('click', async e => {
    if (e.target === dlg) { dlg.close(); return; }
    const acct = e.target.closest('[data-acct]');
    if (acct && dlg.contains(acct)) { e.preventDefault(); await addSite({ account: acct.dataset.acct }); return; }
    if (e.target.closest('[data-add]')) { await addSite({ site: other.value.trim() }); return; }
    const b = e.target.closest('[data-do]');
    if (!b || !dlg.contains(b)) return;
    if (b.dataset.do === 'close') dlg.remove();
    if (b.dataset.do === 'unpost') { confirm.hidden = false; unpostBtn.hidden = true; }
    if (b.dataset.do === 'unpost-no') { confirm.hidden = true; unpostBtn.hidden = !sitesOf(current).length; }
    if (b.dataset.do === 'unpost-yes') {
      b.disabled = true;
      try {
        const r = await api('/api/fb/drafts/posted', { method: 'POST', body: { id: current.id, posted: false } });
        applyPosted(r);
        loadFb().catch(() => {});
        dlg.remove();
        toast('Back in Post Drafts');
      } catch (err) { toast(err.message); b.disabled = false; }
    }
    if (b.dataset.do === 'delete') {
      const r = await api('/api/fb/drafts/delete', { method: 'POST', body: { id: current.id } });
      S.drafts = S.drafts.filter(x => x.id !== current.id);
      if (r?.siteMarks) S.siteMarks = r.siteMarks;
      writeLocal();
      renderDrafts();
      renderPostedBtn();
      renderStories();
      if (S.sheet) renderSheet();
      dlg.remove();
    }
  });
  other.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); } });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  paint();
  dlg.showModal();
  (sitesOf(current).length ? dlg.querySelector('[data-do="close"]') : buttons[0])?.focus();
}

function renderPostedPanel() {
  const panel = qs('#postedPanel');
  if (!panel) return;
  const items = S.drafts.filter(d => d.posted).sort((a, b) => (b.posted.at || 0) - (a.posted.at || 0));
  if (!items.length) { panel.replaceChildren(h('div', { class: 'empty', style: { gridColumn: '1 / -1' } }, 'Nothing posted yet.')); return; }
  panel.replaceChildren(...items.slice(0, 24).map(d => h('button', { type: 'button', class: 'posted-sq', 'data-fb-act': 'posted-open', 'data-id': d.id },
    badgeRow(sitesOf(d), 'posted-sq-badges') || h('b', {}, 'Posted'),
    h('b', { class: 'posted-sq-title' }, (d.headline || d.source?.title || 'Posted').slice(0, 110)),
    h('span', {}, new Date(d.posted.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })))));
}

async function refreshCol(col) {
  const buttons = [...document.querySelectorAll(`.col-refresh[data-col="${col}"]`)];
  buttons.forEach(b => { b.classList.add('spinning'); b.disabled = true; });
  try {
    if (col === 'facebook') { S.fb = await api('/api/fb/refresh', { method: 'POST', body: {} }); S.stories = S.fb.stories || []; mergeDrafts(S.fb.drafts || []); renderStories(); renderDrafts(); toast('Facebook Posts refreshed'); }
    else {
      S.sheet = await api('/api/xsheet/refresh', { method: 'POST', body: { which: col } });
      renderSheet();
      toast((col === 'x4' ? 'X 4 Hours' : 'X 36 Hours') + ' refreshed');
    }
  } catch (e) { toast('Refresh failed: ' + e.message); }
  finally { buttons.forEach(b => { b.classList.remove('spinning'); b.disabled = false; }); }
}

function ensureLink() {
  if (qs('#linkDlg')) return;
  const dlg = h('dialog', { id: 'linkDlg', class: 'dlg' },
    h('form', { class: 'dlg-inner', id: 'linkForm' },
      h('h3', {}, 'Post from a link'),
      h('p', { class: 'muted small' }, 'Paste an article or post URL. It is added to Facebook Posts and a write-up starts in Post Drafts.'),
      h('label', { class: 'small', for: 'linkUrl' }, 'Link'),
      h('input', { id: 'linkUrl', class: 'link-field', type: 'url', placeholder: 'https://', required: true }),
      h('label', { class: 'small', for: 'linkNotes' }, 'Optional notes or pasted text'),
      h('textarea', { id: 'linkNotes', class: 'link-field', rows: '5', placeholder: 'Paste the article if you have it' }),
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost', id: 'linkCancel' }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn btn-strong', id: 'linkGo' }, 'Add and write post'))));
  document.body.append(dlg);
  dlg.querySelector('#linkCancel').addEventListener('click', () => dlg.close());
  dlg.querySelector('#linkForm').addEventListener('submit', async e => {
    e.preventDefault();
    const go = dlg.querySelector('#linkGo');
    go.disabled = true;
    try {
      const r = await api('/api/fb/link', { method: 'POST', body: { url: dlg.querySelector('#linkUrl').value.trim(), text: dlg.querySelector('#linkNotes').value } });
      if (r.story) {
        S.stories = [r.story, ...S.stories.filter(s => s.id !== r.story.id)];
        renderStories();
      }
      upsert(r.draft);
      dlg.close();
      dlg.querySelector('#linkUrl').value = '';
      dlg.querySelector('#linkNotes').value = '';
      scrollDraft(r.draft.id);
      toast('Link added');
    } catch (err) { toast(err.message); }
    finally { go.disabled = false; }
  });
}

async function fileToDataUrl(file) {
  const bmp = await createImageBitmap(file);
  const max = 1400;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

// ---------- graphic maker (1080×1350) ----------
const gm = { draftId: null, headline: '', layout: 'auto', autoFit: true, headlineSize: 105, watermark: true, photos: [], active: 0, custom: false, rects: [], drag: null, cache: new Map() };

function pickedPhotos(d) {
  const picked = new Set(d.picked || []);
  const list = (d.images || []).filter(i => !picked.size || picked.has(i.id));
  const urls = (list.length ? list : (d.images || [])).map(i => i.url).filter(Boolean).slice(0, 4);
  return urls.map(url => ({ url, zoom: 100, panX: 0, panY: 0 }));
}
function openMaker(d) {
  ensureMaker();
  const g = d.graphic;
  gm.draftId = d.id;
  gm.headline = d.headline || d.source?.title || '';
  gm.layout = g?.layout || 'auto';
  gm.autoFit = g?.autoFit !== false;
  gm.headlineSize = g?.headlineSize || 105;
  gm.watermark = g?.watermark !== false;
  gm.custom = !!g?.custom;
  gm.active = g?.active || 0;
  const base = g?.photos?.length ? g.photos.map(p => ({ ...p })) : pickedPhotos(d);
  gm.photos = base.slice(0, 4);
  const dlg = qs('#graphicDlg');
  dlg.querySelector('#gmHeadline').value = gm.headline;
  dlg.querySelector('#gmFit').checked = gm.autoFit;
  dlg.querySelector('#gmSize').value = gm.headlineSize;
  dlg.querySelector('#gmMark').checked = gm.watermark;
  dlg.querySelector('#gmZoom').value = (gm.photos[gm.active] || gm.photos[0] || { zoom: 100 }).zoom;
  paintLayoutButtons();
  dlg.showModal();
  drawMaker();
}
function ensureMaker() {
  if (qs('#graphicDlg')) return;
  const dlg = h('dialog', { id: 'graphicDlg', class: 'dlg graphic-dlg' },
    h('div', { class: 'dlg-inner' },
      h('div', { class: 'dlg-title' }, h('h3', {}, 'Graphic'), h('button', { type: 'button', class: 'btn btn-ghost', id: 'gmClose' }, 'Close')),
      h('div', { class: 'graphic-wrap' },
        h('div', { class: 'graphic-controls' },
          h('label', { class: 'small' }, 'Headline'),
          h('textarea', { id: 'gmHeadline', rows: '4' }),
          h('div', { class: 'layout-row', id: 'gmLayouts' },
            ...['single', 'split', 'triple', 'quad', 'breaking'].map(k => h('button', { type: 'button', class: 'btn btn-ghost', 'data-layout': k }, k === 'quad' ? '2×2' : k[0].toUpperCase() + k.slice(1)))),
          h('div', { class: 'gm-row' }, h('span', { class: 'small' }, 'Watermark'), h('input', { id: 'gmMark', type: 'checkbox' })),
          h('label', { class: 'small' }, 'Headline size ', h('span', { id: 'gmSizeLabel' }, '105px')),
          h('input', { id: 'gmSize', class: 'gm-slider', type: 'range', min: '40', max: '130', value: '105' }),
          h('label', { class: 'small gm-row' }, h('input', { id: 'gmFit', type: 'checkbox', checked: true }), ' Auto-fit'),
          h('label', { class: 'small' }, 'Zoom ', h('span', { id: 'gmZoomLabel' }, '100%')),
          h('input', { id: 'gmZoom', class: 'gm-slider', type: 'range', min: '50', max: '400', value: '100' }),
          h('div', { class: 'gm-row' },
            h('button', { type: 'button', class: 'btn btn-ghost', id: 'gmFitBtn' }, 'Fit'),
            h('button', { type: 'button', class: 'btn btn-ghost', id: 'gmCenter' }, 'Re-center')),
          h('div', { class: 'gm-row' },
            h('button', { type: 'button', class: 'btn btn-strong', id: 'gmAttach' }, 'Attach'),
            h('button', { type: 'button', class: 'btn btn-ghost', id: 'gmDl' }, 'Download PNG'))),
        h('div', { class: 'graphic-stage' }, h('canvas', { id: 'gmCanvas', width: '1080', height: '1350' })))));
  document.body.append(dlg);
  dlg.querySelector('#gmClose').onclick = () => dlg.close();
  dlg.querySelector('#gmHeadline').addEventListener('input', e => { gm.headline = e.target.value; gm.custom = true; drawMaker(); });
  dlg.querySelector('#gmLayouts').addEventListener('click', e => {
    const b = e.target.closest('[data-layout]'); if (!b) return;
    const need = { single: 1, split: 2, triple: 3, quad: 4, breaking: 1 }[b.dataset.layout];
    if ((gm.photos.length || 0) < need && b.dataset.layout !== 'breaking') { toast('Add ' + need + ' photos first'); return; }
    gm.layout = b.dataset.layout; gm.custom = true; paintLayoutButtons(); drawMaker();
  });
  dlg.querySelector('#gmMark').addEventListener('change', e => { gm.watermark = e.target.checked; gm.custom = true; drawMaker(); });
  dlg.querySelector('#gmFit').addEventListener('change', e => { gm.autoFit = e.target.checked; drawMaker(); });
  dlg.querySelector('#gmSize').addEventListener('input', e => { gm.headlineSize = Number(e.target.value); gm.autoFit = false; dlg.querySelector('#gmFit').checked = false; drawMaker(); });
  dlg.querySelector('#gmZoom').addEventListener('input', e => { const p = gm.photos[gm.active]; if (p) { p.zoom = Number(e.target.value); gm.custom = true; drawMaker(); } });
  const reset = (zoom) => { const p = gm.photos[gm.active]; if (!p) return; p.zoom = zoom ? 100 : p.zoom; p.panX = 0; p.panY = 0; dlg.querySelector('#gmZoom').value = p.zoom; gm.custom = true; drawMaker(); };
  dlg.querySelector('#gmFitBtn').onclick = () => reset(true);
  dlg.querySelector('#gmCenter').onclick = () => reset(false);
  dlg.querySelector('#gmAttach').onclick = () => attachGraphic();
  dlg.querySelector('#gmDl').onclick = () => downloadGraphic();
  const canvas = dlg.querySelector('#gmCanvas');
  canvas.addEventListener('pointerdown', e => {
    const hit = hitRect(e);
    if (hit) gm.active = hit;
    const p = gm.photos[gm.active]; if (!p) return;
    gm.drag = { i: gm.active, x: e.clientX, y: e.clientY, panX: p.panX, panY: p.panY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!gm.drag) return;
    const rect = canvas.getBoundingClientRect();
    const scale = 1080 / rect.width;
    const p = gm.photos[gm.drag.i]; if (!p) return;
    p.panX = gm.drag.panX + (e.clientX - gm.drag.x) * scale;
    p.panY = gm.drag.panY + (e.clientY - gm.drag.y) * scale;
    gm.custom = true;
    drawMaker();
  });
  canvas.addEventListener('pointerup', () => { gm.drag = null; });
  canvas.addEventListener('dblclick', () => { const p = gm.photos[gm.active]; if (!p) return; p.zoom = 100; p.panX = 0; p.panY = 0; dlg.querySelector('#gmZoom').value = 100; drawMaker(); });
}
function paintLayoutButtons() {
  const mode = resolvedLayout();
  for (const b of qs('#gmLayouts').querySelectorAll('[data-layout]')) b.classList.toggle('on', b.dataset.layout === (gm.layout === 'auto' ? mode : gm.layout));
}
function resolvedLayout() {
  if (gm.layout && gm.layout !== 'auto') return gm.layout;
  const n = gm.photos.length;
  return n >= 4 ? 'quad' : n === 3 ? 'triple' : n === 2 ? 'split' : 'single';
}
function hitRect(e) {
  const canvas = qs('#gmCanvas');
  const box = canvas.getBoundingClientRect();
  const x = (e.clientX - box.left) * (1080 / box.width);
  const y = (e.clientY - box.top) * (1350 / box.height);
  for (let i = gm.rects.length - 1; i >= 0; i--) {
    const r = gm.rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.i;
  }
  return 0;
}
function loadImg(url) {
  if (gm.cache.has(url)) return gm.cache.get(url);
  const p = new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = imgSrc(url);
  });
  gm.cache.set(url, p);
  return p;
}
function wrapText(ctx, text, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > max && line) { lines.push(line); line = w; }
    else line = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}
function font(size) { return `700 ${size}px "League Spartan", "Arial Black", Impact, sans-serif`; }
function measureHeadline(ctx, text, size) {
  ctx.font = font(size);
  const lines = wrapText(ctx, text, 1032);
  const lh = Math.round(size * 1.05);
  return { lines, lh, photoTop: Math.min(1350 - 420, 182 + lines.length * lh + 28) };
}
function fitHeadline(ctx, text) {
  for (let size = 130; size >= 40; size -= 2) {
    const m = measureHeadline(ctx, text, size);
    if (1350 - m.photoTop >= 520 && m.lines.length <= 6) return { size, ...m };
  }
  const m = measureHeadline(ctx, text, 40);
  return { size: 40, ...m };
}
function drawPhoto(ctx, img, rect, photo) {
  const { x, y, w, h } = rect;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = img ? '#111' : '#e5e7eb'; ctx.fillRect(x, y, w, h);
  if (img) {
    const zoom = Math.min(400, Math.max(50, photo.zoom || 100)) / 100;
    const cover = Math.max(w / img.width, h / img.height);
    const dw = img.width * cover * zoom, dh = img.height * cover * zoom;
    let dx = x + (w - dw) / 2 + (photo.panX || 0);
    let dy = y + (photo.panY || 0);
    if (dh < h) dy = y + (h - dh) / 2 + (photo.panY || 0);
    if (dw >= w) dx = Math.min(x, Math.max(x + w - dw, dx));
    if (dh >= h) dy = Math.min(y, Math.max(y + h - dh, dy));
    ctx.drawImage(img, dx, dy, dw, dh);
  }
  ctx.restore();
}
function drawStar(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const rad = i % 2 ? r * 0.42 : r;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath(); ctx.fill();
}
function drawAvatar(ctx) {
  const x = 16, y = 14, s = 140;
  ctx.save();
  ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2); ctx.clip();
  const stripes = ['#b91c1c', '#fff', '#b91c1c', '#fff', '#b91c1c', '#fff', '#b91c1c'];
  stripes.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(x, y + i * (s / 7), s, s / 7 + 1); });
  ctx.fillStyle = '#1e3a5f'; ctx.fillRect(x, y, s * 0.44, s * 0.54);
  ctx.fillStyle = '#fff'; drawStar(ctx, x + s * 0.22, y + s * 0.27, 16);
  ctx.restore();
}
async function drawMaker() {
  const canvas = qs('#gmCanvas'); if (!canvas) return;
  const ctx = canvas.getContext('2d');
  try { await document.fonts.load('700 80px "League Spartan"'); } catch { /* fallback font */ }
  const imgs = await Promise.all(gm.photos.map(p => loadImg(p.url)));
  const mode = resolvedLayout();
  const breaking = mode === 'breaking';
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1080, 1350);
  let photoTop = 0;
  if (!breaking) {
    drawAvatar(ctx);
    ctx.fillStyle = '#111'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = font(40); ctx.fillText('American Patriot News', 176, 78);
    ctx.fillStyle = '#6b7280'; ctx.font = '600 28px "League Spartan", Arial, sans-serif';
    ctx.fillText('@AmericanPatriotNews', 176, 124);
    const fitted = gm.autoFit ? fitHeadline(ctx, gm.headline) : { size: gm.headlineSize, ...measureHeadline(ctx, gm.headline, gm.headlineSize) };
    ctx.fillStyle = '#111'; ctx.font = font(fitted.size); ctx.textBaseline = 'top';
    fitted.lines.forEach((line, i) => ctx.fillText(line, 24, 182 + i * fitted.lh));
    photoTop = fitted.photoTop;
    ctx.fillStyle = RED; ctx.fillRect(0, photoTop - 8, 1080, 8);
    const label = qs('#gmSizeLabel'); if (label) label.textContent = fitted.size + 'px';
    const size = qs('#gmSize'); if (size && gm.autoFit) size.value = fitted.size;
  }
  const area = breaking ? { x: 0, y: 0, w: 1080, h: 1350 } : { x: 0, y: photoTop, w: 1080, h: 1350 - photoTop };
  const rects = photoRects(mode === 'breaking' ? (gm.photos.length >= 4 ? 'quad' : gm.photos.length === 3 ? 'triple' : gm.photos.length === 2 ? 'split' : 'single') : (mode === 'breaking' ? 'single' : mode), area);
  gm.rects = rects.map((r, i) => ({ ...r, i }));
  rects.forEach((r, i) => drawPhoto(ctx, imgs[i] || null, r, gm.photos[i] || { zoom: 100, panX: 0, panY: 0 }));
  if (rects.length > 1) {
    ctx.fillStyle = RED;
    if (rects.length === 2) ctx.fillRect(area.x + area.w / 2 - 3, area.y, 6, area.h);
    if (rects.length === 3) { ctx.fillRect(area.x + area.w / 2 - 3, area.y, 6, area.h); ctx.fillRect(area.x + area.w / 2, area.y + area.h / 2 - 3, area.w / 2, 6); }
    if (rects.length === 4) { ctx.fillRect(area.x + area.w / 2 - 3, area.y, 6, area.h); ctx.fillRect(area.x, area.y + area.h / 2 - 3, area.w, 6); }
  }
  if (breaking) {
    ctx.fillStyle = RED; ctx.fillRect(0, 1188, 1080, 162);
    ctx.fillStyle = '#fff'; ctx.font = font(92); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('BREAKING', 540, 1269);
    ctx.textAlign = 'left';
  } else if (gm.watermark) {
    ctx.save();
    ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
    ctx.font = font(40); ctx.textBaseline = 'alphabetic';
    ctx.fillText('AMERICAN', 28, 1350 - 78);
    ctx.fillText('PATRIOT NEWS', 28, 1350 - 32);
    ctx.restore();
  }
  const z = qs('#gmZoomLabel'); const p = gm.photos[gm.active]; if (z && p) z.textContent = Math.round(p.zoom || 100) + '%';
}
function photoRects(mode, area) {
  const { x, y, w, h } = area;
  if (mode === 'split') return [{ x, y, w: w / 2, h }, { x: x + w / 2, y, w: w / 2, h }];
  if (mode === 'triple') return [{ x, y, w: w / 2, h }, { x: x + w / 2, y, w: w / 2, h: h / 2 }, { x: x + w / 2, y: y + h / 2, w: w / 2, h: h / 2 }];
  if (mode === 'quad') return [{ x, y, w: w / 2, h: h / 2 }, { x: x + w / 2, y, w: w / 2, h: h / 2 }, { x, y: y + h / 2, w: w / 2, h: h / 2 }, { x: x + w / 2, y: y + h / 2, w: w / 2, h: h / 2 }];
  return [{ x, y, w, h }];
}
function thumbOf() {
  const src = qs('#gmCanvas');
  const c = document.createElement('canvas');
  c.width = 216; c.height = 270;
  c.getContext('2d').drawImage(src, 0, 0, 216, 270);
  return c.toDataURL('image/jpeg', 0.7);
}
async function persistGraphic(close) {
  const d = draftById(gm.draftId); if (!d) return;
  d.headline = gm.headline;
  d.graphic = { layout: gm.layout, autoFit: gm.autoFit, headlineSize: Number(qs('#gmSize')?.value) || gm.headlineSize, watermark: gm.watermark, custom: true, active: gm.active, photos: gm.photos, thumb: thumbOf() };
  const card = document.querySelector(`[data-draft="${CSS.escape(d.id)}"] .draft-headline`);
  if (card) card.value = d.headline;
  await api('/api/fb/drafts/save', { method: 'POST', body: { id: d.id, headline: d.headline, body: d.body, graphic: d.graphic } });
  writeLocal();
  renderDrafts();
  if (close) qs('#graphicDlg')?.close();
}
function attachGraphic() { persistGraphic(true).then(() => toast('Graphic attached')).catch(e => toast(e.message)); }
function downloadGraphic() {
  const a = document.createElement('a');
  a.href = qs('#gmCanvas').toDataURL('image/png');
  a.download = 'american-patriot-news.png';
  a.click();
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-fb-act]');
  if (b) {
    const act = b.dataset.fbAct;
    const id = b.dataset.id;
    try {
      if (act === 'x') { e.preventDefault(); await startX(b.dataset.url, b); }
      else if (act === 'story') await startStory(id, b);
      else if (act === 'open') scrollDraft(id);
      else if (act === 'copy') await copyDraft(id, b);
      else if (act === 'save') await saveDraft(id);
      else if (act === 'regen') { const r = await api('/api/fb/drafts/regenerate', { method: 'POST', body: { id } }); upsert(r.draft); }
      else if (act === 'posted') openPosted(draftById(id));
      else if (act === 'delete') {
        const r = await api('/api/fb/drafts/delete', { method: 'POST', body: { id } });
        S.drafts = S.drafts.filter(d => d.id !== id);
        if (r?.siteMarks) S.siteMarks = r.siteMarks;
        writeLocal(); renderDrafts(); renderPostedBtn(); renderStories(); if (S.sheet) renderSheet(); toast('Draft deleted');
      } else if (act === 'graphic') openMaker(draftById(id));
      else if (act === 'addsrc') {
        const card = b.closest('[data-draft]');
        const text = card.querySelector('[data-field="source"]').value.trim();
        const url = /^https?:\/\//i.test(text) ? text.split(/\s/)[0] : '';
        const r = await api('/api/fb/drafts/source', { method: 'POST', body: { id, url, text: url ? '' : text } });
        if (r.message) toast(r.message);
        else { card.querySelector('[data-field="source"]').value = ''; upsert(r.draft); }
      } else if (act === 'pick') {
        const d = draftById(id); if (!d) return;
        const img = b.dataset.img;
        d.picked = d.picked || [];
        d.picked = d.picked.includes(img) ? d.picked.filter(x => x !== img) : [...d.picked, img].slice(0, 4);
        if (!d.graphic?.custom) d.graphic = null;
        b.classList.toggle('on');
        api('/api/fb/drafts/save', { method: 'POST', body: { id, picked: d.picked } }).catch(() => {});
      } else if (act === 'posted-open') openPosted(draftById(id));
    } catch (err) { toast(err.message || 'Something went wrong'); }
    return;
  }
  const ref = e.target.closest('.col-refresh');
  if (ref && ['facebook', 'x4', 'x36'].includes(ref.dataset.col)) { e.preventDefault(); refreshCol(ref.dataset.col); }
});

document.addEventListener('input', e => {
  const card = e.target.closest?.('[data-draft]');
  if (!card) return;
  if (e.target.dataset.field === 'file') return;
  card.dataset.dirty = '1';
  const d = draftById(card.dataset.draft);
  if (!d) return;
  if (e.target.dataset.field === 'headline') d.headline = e.target.value;
  if (e.target.dataset.field === 'body') d.body = e.target.value;
  if (e.target.dataset.field === 'scheduleAt') d.scheduleAt = e.target.value;
  if (e.target.dataset.field === 'scheduleNote') d.scheduleNote = e.target.value;
  if (e.target.classList.contains('draft-headline') || e.target.classList.contains('draft-body')) paintCount(card);
});
document.addEventListener('change', async e => {
  const input = e.target;
  if (input?.dataset?.field !== 'file' || !input.files?.[0]) return;
  const card = input.closest('[data-draft]');
  const id = card?.dataset.draft;
  try {
    const dataUrl = await fileToDataUrl(input.files[0]);
    const r = await api('/api/fb/drafts/image', { method: 'POST', body: { id, dataUrl } });
    upsert(r.draft);
    toast('Photo attached');
  } catch (err) { toast(err.message); }
  input.value = '';
});

qs('#postedBtn')?.addEventListener('click', e => {
  e.stopPropagation();
  const panel = qs('#postedPanel');
  panel.hidden = !panel.hidden;
  qs('#postedBtn').setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  if (!panel.hidden) renderPostedPanel();
});
document.addEventListener('click', e => { if (!e.target.closest('.posted-wrap')) { const p = qs('#postedPanel'); if (p) p.hidden = true; } });
qs('#linkBtn')?.addEventListener('click', () => { ensureLink(); qs('#linkDlg').showModal(); });
qs('#q')?.addEventListener('input', () => { S.q = qs('#q').value; renderSheet(); renderStories(); });
window.__exxRefresh = refreshCol;

async function boot() {
  for (const id of ['b-x4', 'b-x36', 'b-fb']) qs('#' + id)?.replaceChildren(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  ensureLink();
  const local = readLocal();
  try {
    let data = await api('/api/fb');
    if (local?.drafts?.length) {
      const have = new Set((data.drafts || []).map(d => d.id));
      const extra = local.drafts.filter(d => d?.id && !have.has(d.id));
      if (extra.length) data = await api('/api/fb/restore', { method: 'POST', body: { drafts: extra } });
    }
    S.fb = data; S.stories = data.stories || []; S.drafts = data.drafts || []; S.siteMarks = data.siteMarks || {};
    writeLocal();
    renderStories(); renderDrafts(); renderPostedBtn(); armPoll();
  } catch (e) {
    if (local?.drafts?.length) {
      S.drafts = local.drafts; S.siteMarks = local.siteMarks || {};
      renderDrafts(); renderPostedBtn();
    }
    toast('Facebook drafts: ' + e.message);
  }
  try { await loadSheet(); } catch (e) { toast('X sheet: ' + e.message); }
  setInterval(() => loadSheet().catch(() => {}), 10 * 60e3);
}
boot();
