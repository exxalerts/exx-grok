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
const matchQ = text => {
  const raw = qs('#q') ? qs('#q').value : (S.q || '');
  const q = String(raw || '').trim().toLowerCase();
  return !q || String(text || '').toLowerCase().includes(q);
};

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
function marksKey() {
  const posted = S.drafts.filter(d => d.posted).map(d => d.id + ':' + sitesOf(d).map(s => s.id).join(',')).join(';');
  return JSON.stringify(S.siteMarks || {}) + '|' + posted;
}
function syncCardSites(body, items, urlsOf) {
  for (const it of items) {
    const el = body.querySelector(`article[data-id="${CSS.escape(it.id)}"]`);
    if (!el) continue;
    it.postedAccounts = postedAccountsForStory({ id: it.id, url: it.url, pubUrl: it.pubUrl || '', title: it.title });
    const custom = sitesFor(it.id, ...urlsOf(it)).filter(s => s.custom);
    const row = badgeRow(custom, 'card-sites');
    const old = el.querySelector('.card-sites');
    if (old && row) old.replaceWith(row);
    else if (old) old.remove();
    else if (row) el.querySelector('.meta')?.after(row);
  }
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
      graphic: d.graphic ? { ...d.graphic, preview: '', thumb: (d.graphic.thumb || '').length > 60000 ? '' : d.graphic.thumb, photos: (d.graphic.photos || []).filter(p => p.url && !String(p.url).startsWith('data:')), makerState: compactLocalMakerState(d.graphic.makerState) } : null,
      images: (d.images || []).filter(i => i.url && !String(i.url).startsWith('data:')),
    }));
    localStorage.setItem(LS, JSON.stringify({ drafts, siteMarks: S.siteMarks || {} }));
  } catch { /* private mode or quota */ }
}

function draftFieldEditing(el) {
  const ae = document.activeElement;
  return !!(el && ae && el.contains(ae) && ae.tagName === 'TEXTAREA');
}
function draftCardBusy(el) {
  if (!el) return false;
  if (el.dataset.dirty === '1' || el.dataset.saving === '1') return true;
  return draftFieldEditing(el);
}
function anyDraftBusy() {
  return [...document.querySelectorAll('#b-drafts [data-draft]')].some(draftCardBusy);
}
function captureDraftView() {
  const ae = document.activeElement;
  const card = ae && ae.closest ? ae.closest('[data-draft]') : null;
  const view = { x: window.scrollX, y: window.scrollY, draft: '', field: '', start: null, end: null, top: 0, left: 0 };
  if (!card || !ae) return view;
  view.draft = card.dataset.draft || '';
  view.field = ae.dataset?.field || '';
  if ('selectionStart' in ae) {
    view.start = ae.selectionStart;
    view.end = ae.selectionEnd;
    view.top = ae.scrollTop;
    view.left = ae.scrollLeft;
  }
  return view;
}
function restoreDraftView(view) {
  if (!view) return;
  if (view.draft && view.field) {
    const card = document.querySelector(`[data-draft="${CSS.escape(view.draft)}"]`);
    const el = card?.querySelector(`[data-field="${view.field}"]`);
    if (el) {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      if (view.start != null && 'selectionStart' in el) {
        try { el.setSelectionRange(view.start, view.end); } catch { /* ignore */ }
        el.scrollTop = view.top;
        el.scrollLeft = view.left;
      }
    }
  }
  if (window.scrollX !== view.x || window.scrollY !== view.y) window.scrollTo(view.x, view.y);
}

function mergeDrafts(list) {
  const prev = new Map(S.drafts.map(d => [d.id, d]));
  S.drafts = (list || []).map(n => {
    const old = prev.get(n.id);
    const card = document.querySelector(`[data-draft="${CSS.escape(n.id)}"]`);
    if (old && (draftCardBusy(card) || card?.dataset.dirty === '1' || card?.dataset.saving === '1')) {
      n.headline = old.headline; n.body = old.body;
    }
    return n;
  });
}

async function fetchFb() {
  for (let i = 0; i < 24; i++) {
    try { return await api('/api/fb'); }
    catch (e) {
      if (Number(e.code) !== 503) throw e;
      await new Promise(r => setTimeout(r, 250));
    }
  }
  return api('/api/fb');
}
async function loadFb() {
  const data = await fetchFb();
  S.fb = data;
  S.stories = data.stories || [];
  mergeDrafts(data.drafts || []);
  const prevMarks = JSON.stringify(S.siteMarks || {});
  S.siteMarks = data.siteMarks || {};
  writeLocal();
  const view = captureDraftView();
  renderStories();
  renderDrafts();
  renderPostedBtn();
  if (S.sheet && JSON.stringify(S.siteMarks || {}) !== prevMarks) renderSheet();
  if (qs('#postedPanel') && !qs('#postedPanel').hidden) renderPostedPanel();
  restoreDraftView(view);
  armPoll();
}
async function loadSheet() {
  S.sheet = await api('/api/xsheet');
  renderSheet();
}
function armPoll() {
  clearTimeout(armPoll._t);
  const hot = S.drafts.some(d => d.status === 'generating') || S.fb?.refreshing;
  armPoll._t = setTimeout(() => { loadFb().catch(() => {}); }, hot ? 2000 : 20000);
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

let sheetSig = { x4: '', x36: '' };
function renderSheet() {
  const editing = anyDraftBusy();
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
    const sig = items.map(it => [it.id, it.rank, it.title, it.impressions, it.likes, it.url].join(':')).join('|') + '|' + (S.q || '') + '|' + (pack.error || '') + '|' + marksKey();
    if ((editing && body.childElementCount) || (sig === sheetSig[which] && body.childElementCount)) {
      syncCardSites(body, items, it => [it.url]);
      continue;
    }
    sheetSig[which] = sig;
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
        : h('button', { type: 'button', class: 'btn btn-strong', 'data-fb-act': 'story', 'data-id': s.id }, 'FB'),
      postedBtn(s)));
}

let storiesSig = '';
function renderStories() {
  const body = qs('#b-fb');
  if (!body) return;
  const items = S.stories.filter(s => matchQ(`${s.title} ${s.summary} ${s.src} ${s.who}`));
  qs('#n-fb').textContent = String(S.stories.length);
  const msg = qs('#m-fb');
  if (msg) msg.textContent = S.fb?.error ? S.fb.error : (S.fb?.status || '');
  const sig = items.map(s => [s.id, s.title, s.summary, s.image, s.ts, s.src, s.tag, s.who].join(':')).join('|') + '|' + (S.q || '') + '|' + (S.fb?.error || '') + '|' + (S.fb?.status || '') + '|' + marksKey();
  if ((anyDraftBusy() && body.childElementCount) || (sig === storiesSig && body.childElementCount)) {
    syncCardSites(body, items, s => [s.url, s.pubUrl]);
    paintAllPosted();
    return;
  }
  storiesSig = sig;
  body.replaceChildren(...(items.length ? items.map(storyCard) : [h('div', { class: 'empty' }, 'No Facebook stories yet.')]));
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

function writerLabel(d) {
  if (d.writer === 'bot') return 'Written by Grok Bot';
  if (d.writer === 'site') return 'Written by site generator';
  return '';
}
function writingNote(d) {
  if (d.writingWith === 'bot') return 'Writing with Grok Bot...';
  return 'Generating write-up...';
}

function draftCard(d) {
  const gen = d.status === 'generating';
  const n = wordsOf(d.headline, d.body);
  const wrote = writerLabel(d);
  const el = h('article', { class: 'draft-card', 'data-draft': d.id, 'data-status': d.status, 'data-writing': d.writingWith || '', 'data-writer': d.writer || '', 'data-media': draftMediaKey(d) },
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
        h('div', { class: 'gen-note' }, h('span', { class: 'dots' }, h('b'), h('b'), h('b')), writingNote(d)))
      : h('textarea', { class: 'draft-body', 'data-field': 'body', placeholder: 'Write-up' }, d.body || ''),
    !gen && wrote ? h('div', { class: 'writer-label' }, wrote) : null,
    d.error ? h('div', { class: 'note err' }, d.error) : null,
    h('div', { class: 'src-row' },
      h('textarea', { class: 'src-box', rows: '2', 'data-field': 'source', placeholder: 'Link or article text' })),
    h('button', { type: 'button', class: 'btn btn-strong', 'data-fb-act': 'addsrc', 'data-id': d.id }, 'Add'),
    photoRow(d),
    (d.graphic?.thumb || d.graphic?.preview) ? h('button', { type: 'button', class: 'g-thumb', 'data-fb-act': 'edit-graphic', 'data-id': d.id }, h('img', { src: d.graphic.preview || d.graphic.thumb, alt: '' })) : null,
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

function photoDelBtn(d, im) {
  return h('button', {
    type: 'button',
    class: 'photo-x',
    'data-fb-act': 'delphoto',
    'data-id': d.id,
    'data-img': im.id,
    'aria-label': 'Delete photo',
    title: 'Delete photo',
  }, '×');
}

function photoRow(d) {
  const row = h('div', { class: 'thumb-row' });
  for (const im of d.images || []) {
    const on = (d.picked || []).includes(im.id);
    const tile = h('div', { class: 'thumb-tile' },
      h('button', { type: 'button', class: on ? 'thumb-pick on' : 'thumb-pick', 'data-fb-act': 'pick', 'data-id': d.id, 'data-img': im.id }, h('img', { src: imgSrc(im.url), alt: '' })),
      photoDelBtn(d, im));
    tile.querySelector('img').addEventListener('error', () => tile.remove());
    row.append(tile);
  }
  const file = h('input', { type: 'file', accept: 'image/*', 'data-field': 'file', 'aria-label': 'Attach a photo' });
  row.append(file);
  return row;
}

function paintCount(card) {
  const head = card.querySelector('.draft-headline')?.value || '';
  const body = card.querySelector('.draft-body')?.value || '';
  const n = wordsOf(head, body);
  const row = card.querySelector('.word-row');
  if (!row) return;
  const badge = row.querySelector('.word-badge');
  const label = rangeOf(n);
  if (badge) {
    badge.className = 'word-badge ' + rangeCls(n);
    badge.textContent = n + (n === 1 ? ' word' : ' words');
    const left = badge.parentElement;
    if (left) left.replaceChildren(badge, document.createTextNode(label ? ' · ' + label : ''));
  } else {
    row.replaceChildren(...countRow(head, body).childNodes);
  }
}

function draftMediaKey(d) {
  return [(d.images || []).map(i => i.id).join(','), (d.picked || []).join(','), d.graphic?.preview || d.graphic?.thumb ? '1' : '0', (d.graphic?.preview || d.graphic?.thumb || '').length, d.graphic?.maker || '', d.graphic?.makerMode || ''].join('|');
}

function syncDraftMedia(el, d) {
  const row = el.querySelector('.thumb-row');
  if (row) row.replaceWith(photoRow(d));
  const oldThumb = el.querySelector('.g-thumb');
  const src = d.graphic?.preview || d.graphic?.thumb || '';
  if (src) {
    const btn = h('button', { type: 'button', class: 'g-thumb', 'data-fb-act': 'edit-graphic', 'data-id': d.id }, h('img', { src, alt: '' }));
    if (oldThumb) oldThumb.replaceWith(btn);
    else el.querySelector('.draft-actions')?.before(btn);
  } else if (oldThumb) oldThumb.remove();
  el.dataset.media = draftMediaKey(d);
}

function reorderDrafts(grid, active) {
  if (anyDraftBusy()) return;
  let anchor = [...grid.children].find(el => el.dataset?.draft) || null;
  for (const d of active) {
    const el = grid.querySelector(`[data-draft="${CSS.escape(d.id)}"]`);
    if (!el) continue;
    if (el !== anchor) grid.insertBefore(el, anchor);
    anchor = el.nextElementSibling;
    while (anchor && !anchor.dataset?.draft) anchor = anchor.nextElementSibling;
  }
}

function renderDrafts() {
  const grid = qs('#b-drafts');
  if (!grid) return;
  const view = captureDraftView();
  const active = S.drafts.filter(d => !d.posted).sort((a, b) => (b.created || 0) - (a.created || 0));
  qs('#n-drafts').textContent = String(active.length);
  if (!active.length) { grid.replaceChildren(h('div', { class: 'empty' }, 'No drafts yet.')); restoreDraftView(view); return; }
  grid.querySelector('.empty')?.remove();
  for (const d of active) {
    const el = grid.querySelector(`[data-draft="${CSS.escape(d.id)}"]`);
    const busy = draftCardBusy(el);
    const media = draftMediaKey(d);
    if (!el) grid.append(draftCard(d));
    else if (!busy && (el.dataset.status !== d.status || el.dataset.media !== media || el.dataset.writing !== (d.writingWith || '') || el.dataset.writer !== (d.writer || ''))) el.replaceWith(draftCard(d));
    else if (busy && el.dataset.media !== media) syncDraftMedia(el, d);
    else if (!busy && el.dataset.status === 'ready' && d.status === 'ready') {
      const agoEl = el.querySelector('.draft-ago');
      if (agoEl) agoEl.textContent = ago(d.created);
    }
  }
  for (const el of [...grid.querySelectorAll('[data-draft]')]) if (!active.some(d => d.id === el.dataset.draft)) el.remove();
  reorderDrafts(grid, active);
  restoreDraftView(view);
}

function renderPostedBtn() {
  const n = S.drafts.filter(d => d.posted).length;
  const b = qs('#postedBtn');
  if (b) b.textContent = 'Posted (' + n + ')';
}

function draftById(id) { return S.drafts.find(d => d.id === id); }
function fields(card, d) {
  const g = name => card.querySelector(`[data-field="${name}"]`);
  const headlineEl = card?.querySelector('.draft-headline');
  const bodyEl = card?.querySelector('.draft-body');
  return {
    headline: headlineEl ? headlineEl.value : (g('headline')?.value ?? d.headline),
    body: bodyEl ? bodyEl.value : (g('body')?.value ?? d.body),
  };
}

async function saveDraft(id) {
  const d = draftById(id); if (!d) return;
  const card = document.querySelector(`[data-draft="${CSS.escape(id)}"]`);
  const patch = card ? fields(card, d) : { headline: d.headline, body: d.body };
  Object.assign(d, patch);
  if (card) card.dataset.saving = '1';
  try {
    const r = await api('/api/fb/drafts/save', { method: 'POST', body: { id, headline: patch.headline, body: patch.body, picked: d.picked, graphic: d.graphic ? { ...d.graphic, thumb: d.graphic.thumb || '' } : null } });
    Object.assign(d, r.draft);
    if (card) { card.dataset.dirty = ''; card.dataset.saving = ''; }
    writeLocal();
    toast('Edits saved');
    renderDrafts();
  } catch (e) {
    if (card) card.dataset.saving = '';
    throw e;
  }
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
async function startNews(item, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/fb/from-news', { method: 'POST', body: { item } });
    if (!r?.draft?.id) throw new Error('Could not start a draft for that story.');
    upsert(r.draft);
    toast('Moved to Post Drafts');
    scrollDraft(r.draft.id);
    return r.draft;
  } catch (e) {
    toast(e.message);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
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
    if (col === 'facebook') { S.fb = await api('/api/fb/refresh', { method: 'POST', body: {} }); S.stories = S.fb.stories || []; mergeDrafts(S.fb.drafts || []); const view = captureDraftView(); renderStories(); renderDrafts(); restoreDraftView(view); toast('Facebook Posts refreshed'); }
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
      h('label', { class: 'small', for: 'linkUrl' }, 'Link'),
      h('input', { id: 'linkUrl', class: 'link-field', type: 'url', placeholder: 'https://', required: true }),
      h('label', { class: 'small', for: 'linkNotes' }, 'Notes'),
      h('textarea', { id: 'linkNotes', class: 'link-field', rows: '5', placeholder: 'Notes' }),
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

// ---------- graphic makers: pick CollinHQ / ClaytonHQ / TreyHQ ----------
const HQ_MAKERS = [
  { id: 'collinhq', label: 'CollinHQ', src: '/makers/collinhq.html' },
  { id: 'claytonhq', label: 'ClaytonHQ', src: '/makers/claytonhq.html' },
  { id: 'treyhq', label: 'TreyHQ', src: '/makers/treyhq.html' },
];
const gm = { draftId: null, makerId: '', headline: '', photos: [], ready: false, sourceId: 'exx-parent', restore: null, makerMode: '', stateWait: null };
const MAKER_SHELL_KEYS = { collinhq: 'collin-hq-graphic-maker:shell', claytonhq: 'clayton-hq-graphic-maker:shell' };

function makerPhotoSrc(url) {
  const u = String(url || '');
  if (!u) return '';
  if (u.startsWith('data:') || u.startsWith('/') || u.startsWith('blob:')) return u;
  if (/^https?:\/\//i.test(u)) return '/api/img?u=' + encodeURIComponent(u);
  return u;
}
function pickedPhotoUrls(d) {
  const picked = new Set(d.picked || []);
  const list = (d.images || []).filter(i => !picked.size || picked.has(i.id));
  return (list.length ? list : (d.images || [])).map(i => i.url).filter(Boolean).slice(0, 4);
}
function makerPhotoPayload(src, extra = {}) {
  const photo = { kind: extra.kind === 'video' ? 'video' : 'image', src: makerPhotoSrc(src) };
  if (extra.fullPhoto === true) photo.fullPhoto = true;
  if (extra.crop && typeof extra.crop === 'object') photo.crop = extra.crop;
  if (photo.kind === 'video') {
    photo.muted = !!extra.muted;
    if (typeof extra.trimStart === 'number') photo.trimStart = extra.trimStart;
    if (typeof extra.trimEnd === 'number') photo.trimEnd = extra.trimEnd;
  }
  return photo;
}
function compactLocalMakerState(state) {
  if (!state || typeof state !== 'object') return null;
  const photos = (Array.isArray(state.photos) ? state.photos : []).map(p => {
    const src = String(p?.src || '');
    if (!src || src.startsWith('data:') || src.startsWith('blob:')) return null;
    return p;
  }).filter(p => p?.src);
  return { ...state, photos };
}
function packClientMakerPhoto(p, fallbackSrc) {
  if (!p || typeof p !== 'object') return fallbackSrc ? makerPhotoPayload(fallbackSrc) : null;
  let src = String(p.src || '');
  if (!src || src.startsWith('blob:')) src = String(fallbackSrc || '');
  if (!src) return null;
  return makerPhotoPayload(src, p);
}
function packClientMakerState(raw, fallbackPhotos = []) {
  const photosIn = Array.isArray(raw?.photos) ? raw.photos : [];
  const photos = (photosIn.length ? photosIn : fallbackPhotos.map(src => ({ src }))).slice(0, 4)
    .map((p, i) => packClientMakerPhoto(p, fallbackPhotos[i]))
    .filter(p => p?.src);
  const insetItems = (Array.isArray(raw?.inset?.items) ? raw.inset.items : []).slice(0, 4).map(item => {
    const photo = packClientMakerPhoto(item?.photo && typeof item.photo === 'object' ? { ...item, ...item.photo } : item);
    if (!photo) return null;
    return {
      ...photo,
      frame: typeof item?.frame === 'string' ? item.frame : '4:5',
      size: Number.isFinite(Number(item?.size)) ? Number(item.size) : 34,
      cx: Number.isFinite(Number(item?.cx)) ? Number(item.cx) : 0.5,
      cy: Number.isFinite(Number(item?.cy)) ? Number(item.cy) : 0.5,
    };
  }).filter(Boolean);
  const state = {
    type: 'exx-maker-sync:v1',
    text: String(raw?.text || gm.headline || '').slice(0, 400),
    aspect: raw?.aspect === '1:1' ? '1:1' : '4:5',
    photos,
    inset: { enabled: !!(raw?.inset?.enabled && insetItems.length), items: insetItems },
  };
  if (JSON.stringify(state).length > 1600000) {
    state.photos = state.photos.map((p, i) => p.src.startsWith('data:') && fallbackPhotos[i] ? { ...p, src: makerPhotoSrc(fallbackPhotos[i]) } : p);
  }
  return state;
}
function graphicPayload() {
  if (gm.restore) {
    const restored = packClientMakerState(gm.restore, gm.photos);
    return {
      ...restored,
      sourceId: gm.sourceId,
      ts: Date.now(),
      photos: restored.photos.map(p => makerPhotoPayload(p.src, p)),
      inset: {
        enabled: !!restored.inset?.enabled,
        items: (restored.inset?.items || []).map(item => ({ ...makerPhotoPayload(item.src, item), frame: item.frame, size: item.size, cx: item.cx, cy: item.cy })),
      },
    };
  }
  return {
    type: 'exx-maker-sync:v1',
    sourceId: gm.sourceId,
    ts: Date.now(),
    text: gm.headline || '',
    aspect: '4:5',
    photos: gm.photos.map(src => ({ kind: 'image', src: makerPhotoSrc(src) })),
    inset: { enabled: false, items: [] },
  };
}
function makerFrame() { return qs('#hqMakerFrame'); }
function postToMaker() {
  const win = makerFrame()?.contentWindow;
  if (!win) return;
  try { win.postMessage(graphicPayload(), location.origin); } catch { /* frame still loading */ }
}
function onMakerMessage(e) {
  const frame = makerFrame();
  if (!frame || e.source !== frame.contentWindow) return;
  const data = e.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'exx-maker-ready') {
    gm.ready = true;
    postToMaker();
    applyMakerMode();
    enhanceMakerDeletes();
  } else if (data.type === 'exx-maker-sync:v1' && gm.stateWait) {
    gm.stateWait(data);
  }
}
function ensureGraphicUi() {
  if (!qs('#graphicPickDlg')) {
    const pick = h('dialog', { id: 'graphicPickDlg', class: 'dlg graphic-pick-dlg' },
      h('div', { class: 'dlg-inner' },
        h('div', { class: 'dlg-title' },
          h('h3', {}, 'Choose a graphic maker'),
          h('button', { type: 'button', class: 'btn btn-ghost', id: 'gpClose' }, 'Close')),
        h('div', { class: 'hq-pick-grid', id: 'hqPickGrid' },
          ...HQ_MAKERS.map(m => h('button', { type: 'button', class: 'hq-pick', 'data-hq': m.id },
            h('span', { class: 'hq-pick-name' }, m.label))))));
    document.body.append(pick);
    pick.querySelector('#gpClose').onclick = () => pick.close();
    pick.querySelector('#hqPickGrid').addEventListener('click', e => {
      const b = e.target.closest('[data-hq]');
      if (!b) return;
      pick.close();
      launchHqMaker(b.dataset.hq);
    });
  }
  if (!qs('#hqMakerDlg')) {
    const dlg = h('dialog', { id: 'hqMakerDlg', class: 'dlg hq-maker-dlg' },
      h('div', { class: 'hq-maker-shell' },
        h('div', { class: 'hq-maker-bar' },
          h('h3', { id: 'hqMakerTitle' }, 'Graphic'),
          h('div', { class: 'hq-maker-actions' },
            h('button', { type: 'button', class: 'btn btn-ghost', id: 'hqMakerDl' }, 'Download PNG'),
            h('button', { type: 'button', class: 'btn btn-strong', id: 'hqMakerAttach' }, 'Attach'),
            h('button', { type: 'button', class: 'btn btn-ghost', id: 'hqMakerClose' }, 'Close'))),
        h('div', { id: 'hqMakerPhotos', class: 'hq-maker-photos', hidden: true }),
        h('iframe', { id: 'hqMakerFrame', class: 'hq-maker-frame', title: 'Graphic maker', allow: 'clipboard-write; clipboard-read' })));
    document.body.append(dlg);
    dlg.querySelector('#hqMakerClose').onclick = () => closeHqMaker();
    dlg.querySelector('#hqMakerDl').onclick = () => downloadHqGraphic();
    dlg.querySelector('#hqMakerAttach').onclick = () => attachHqGraphic();
    dlg.querySelector('#hqMakerPhotos').addEventListener('click', async e => {
      const btn = e.target.closest('[data-del-img]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      try { await deleteDraftPhoto(btn.dataset.id, btn.dataset.delImg); }
      catch (err) { toast(err.message || 'Could not delete photo'); }
    });
    dlg.addEventListener('close', () => {
      const frame = makerFrame();
      if (frame) frame.removeAttribute('src');
      gm.ready = false;
      gm.restore = null;
      gm.stateWait = null;
    });
    window.addEventListener('message', onMakerMessage);
  }
}
function openMaker(d) {
  if (!d) return;
  ensureGraphicUi();
  gm.draftId = d.id;
  gm.headline = d.headline || d.source?.title || '';
  gm.photos = pickedPhotoUrls(d);
  gm.restore = null;
  gm.makerMode = '';
  qs('#graphicPickDlg').showModal();
}
function openAttachedGraphic(d) {
  if (!d) return;
  const makerId = d.graphic?.maker;
  const maker = HQ_MAKERS.find(m => m.id === makerId);
  if (maker && d.graphic?.makerState) {
    ensureGraphicUi();
    gm.draftId = d.id;
    gm.restore = d.graphic.makerState;
    gm.makerMode = d.graphic.makerMode || '';
    gm.headline = d.graphic.makerState.text || d.headline || d.source?.title || '';
    const fromState = (d.graphic.makerState.photos || []).map(p => canonPhotoUrl(p.src)).filter(Boolean);
    gm.photos = fromState.length ? fromState : pickedPhotoUrls(d);
    launchHqMaker(maker.id);
    return;
  }
  openMaker(d);
}
function primeMakerMode(makerId, mode) {
  const key = MAKER_SHELL_KEYS[makerId];
  if (!key || !mode) return;
  try {
    if (makerId === 'collinhq') localStorage.setItem(key, mode === 'tp' ? 'tp' : 'dt');
    if (makerId === 'claytonhq') localStorage.setItem(key, mode === 'tp' ? 'tp' : 'cr');
  } catch { /* private mode */ }
}
function makerMode() {
  const doc = makerFrame()?.contentDocument;
  const on = doc?.querySelector('[data-mode][aria-selected="true"]');
  return String(on?.dataset?.mode || gm.makerMode || '');
}
function applyMakerMode() {
  const mode = gm.makerMode;
  if (!mode) return;
  const doc = makerFrame()?.contentDocument;
  const tab = doc?.querySelector(`[data-mode="${CSS.escape(mode)}"]`);
  if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
}
function launchHqMaker(id) {
  const maker = HQ_MAKERS.find(m => m.id === id);
  if (!maker) return;
  ensureGraphicUi();
  gm.makerId = maker.id;
  gm.ready = false;
  primeMakerMode(maker.id, gm.makerMode);
  const dlg = qs('#hqMakerDlg');
  dlg.querySelector('#hqMakerTitle').textContent = maker.label;
  const frame = makerFrame();
  frame.title = maker.label + ' Graphic Maker';
  frame.onload = () => {
    setTimeout(() => { if (!gm.ready) { postToMaker(); applyMakerMode(); } }, 500);
    setTimeout(() => { applyMakerMode(); enhanceMakerDeletes(); }, 700);
  };
  frame.src = maker.src;
  renderMakerPhotos();
  dlg.showModal();
}
function closeHqMaker() { qs('#hqMakerDlg')?.close(); }
function canonPhotoUrl(u) {
  const s = String(u || '');
  try {
    const url = new URL(s, location.origin);
    if (url.pathname === '/api/img') return url.searchParams.get('u') || s;
  } catch { /* keep raw */ }
  return s;
}
function draftPhotoList(d) {
  if (!d) return [];
  const picked = new Set(d.picked || []);
  const list = (d.images || []).filter(i => !picked.size || picked.has(i.id));
  return (list.length ? list : (d.images || [])).slice(0, 4);
}
function renderMakerPhotos() {
  const box = qs('#hqMakerPhotos');
  if (!box) return;
  const d = draftById(gm.draftId);
  const photos = draftPhotoList(d);
  box.hidden = !photos.length;
  box.replaceChildren(...photos.map(im => h('div', { class: 'hq-maker-photo' },
    h('img', { src: imgSrc(im.url), alt: '' }),
    h('button', {
      type: 'button',
      class: 'photo-x',
      'data-del-img': im.id,
      'data-id': d.id,
      'aria-label': 'Delete photo',
      title: 'Delete photo',
    }, '×'))));
}
function dropDraftPhotoLocal(d, imageId) {
  const img = (d.images || []).find(i => i.id === imageId);
  d.images = (d.images || []).filter(i => i.id !== imageId);
  d.picked = (d.picked || []).filter(x => x !== imageId);
  if (img) {
    d.removedImages = [...new Set([...(d.removedImages || []), img.url].filter(Boolean))].slice(-24);
    if (d.graphic?.photos) d.graphic.photos = d.graphic.photos.filter(p => p.url !== img.url);
  }
  return img;
}
function refreshMakerAfterPhotoDelete(draftId) {
  if (gm.draftId !== draftId) return;
  const d = draftById(draftId);
  gm.photos = pickedPhotoUrls(d);
  renderMakerPhotos();
  if (gm.ready) postToMaker();
  enhanceMakerDeletes();
}
async function deleteDraftPhoto(draftId, imageId) {
  const d = draftById(draftId);
  if (!d) return;
  const snapshot = {
    images: [...(d.images || [])],
    picked: [...(d.picked || [])],
    removedImages: [...(d.removedImages || [])],
    graphic: d.graphic ? { ...d.graphic, photos: [...(d.graphic.photos || [])] } : d.graphic,
  };
  const img = dropDraftPhotoLocal(d, imageId);
  if (document.activeElement?.classList?.contains('photo-x')) document.activeElement.blur();
  writeLocal();
  renderDrafts();
  refreshMakerAfterPhotoDelete(draftId);
  try {
    const r = await api('/api/fb/drafts/image-delete', { method: 'POST', body: { id: draftId, imageId } });
    upsert(r.draft);
    refreshMakerAfterPhotoDelete(draftId);
    toast(img ? 'Photo deleted' : 'Photo removed');
  } catch (err) {
    Object.assign(d, snapshot);
    writeLocal();
    renderDrafts();
    refreshMakerAfterPhotoDelete(draftId);
    throw err;
  }
}
let enhancingDeletes = false;
function enhanceMakerDeletes() {
  const doc = makerFrame()?.contentDocument;
  if (!doc || enhancingDeletes) return;
  enhancingDeletes = true;
  try {
    enhanceMakerDeletesNow(doc);
  } finally { enhancingDeletes = false; }
}
function enhanceMakerDeletesNow(doc) {
  if (!doc.getElementById('exx-del-style')) {
    const style = doc.createElement('style');
    style.id = 'exx-del-style';
    style.textContent = 'button[aria-label="Remove photo"],button[data-exx-del]{min-width:64px!important;min-height:32px!important;padding:6px 10px!important;border-radius:8px!important;border:1px solid #dc2626!important;background:#fff!important;color:#dc2626!important;font-size:13px!important;font-weight:800!important;line-height:1!important;cursor:pointer!important}';
    doc.head.append(style);
  }
  for (const btn of doc.querySelectorAll('button[aria-label="Remove photo"]')) {
    btn.dataset.exxDel = '1';
    btn.setAttribute('aria-label', 'Delete photo');
    btn.title = 'Delete photo';
    btn.textContent = 'Delete';
  }
  if (!doc.documentElement.dataset.exxDelBound) {
    doc.documentElement.dataset.exxDelBound = '1';
    doc.addEventListener('click', async e => {
      const btn = e.target.closest?.('button[data-exx-del],button[aria-label="Delete photo"],button[aria-label="Remove photo"]');
      if (!btn) return;
      const card = btn.parentElement;
      const src = canonPhotoUrl(card?.querySelector('img')?.src || '');
      const d = draftById(gm.draftId);
      const hit = (d?.images || []).find(i => canonPhotoUrl(i.url) === src || i.url === src);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      try { await deleteDraftPhoto(d.id, hit.id); }
      catch (err) { toast(err.message || 'Could not delete photo'); }
    }, true);
    new MutationObserver(() => enhanceMakerDeletes()).observe(doc.body, { childList: true, subtree: true });
  }
}
function makerCanvas() {
  const doc = makerFrame()?.contentDocument;
  if (!doc) return null;
  const canvases = [...doc.querySelectorAll('canvas')].filter(c => c.width >= 200 && c.height >= 200);
  canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  return canvases[0] || null;
}
function makerHeadline() {
  const doc = makerFrame()?.contentDocument;
  const input = doc?.querySelector('[data-headline-input]');
  return String(input?.value || gm.headline || '').trim();
}
function canvasJpeg(canvas, quality) {
  return canvas.toDataURL('image/jpeg', quality);
}
function requestMakerState() {
  return new Promise(resolve => {
    const win = makerFrame()?.contentWindow;
    if (!win) { resolve(null); return; }
    let done = false;
    const finish = state => {
      if (done) return;
      done = true;
      gm.stateWait = null;
      resolve(state && typeof state === 'object' ? state : null);
    };
    gm.stateWait = finish;
    try { win.postMessage({ type: 'exx-maker-request-state' }, location.origin); }
    catch { finish(null); }
    setTimeout(() => finish(null), 2000);
  });
}
function downloadHqGraphic() {
  try {
    const canvas = makerCanvas();
    if (!canvas) { toast('Graphic is still loading'); return; }
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = (gm.makerId || 'graphic') + '.png';
    a.click();
  } catch (err) {
    toast(err.message || 'Could not download the graphic');
  }
}
async function attachHqGraphic() {
  const d = draftById(gm.draftId); if (!d) return;
  try {
    const canvas = makerCanvas();
    if (!canvas) throw new Error('Graphic is still loading');
    const live = await requestMakerState();
    const headline = String(live?.text || makerHeadline() || '').trim();
    const makerState = packClientMakerState(live || { text: headline, photos: gm.photos.map(src => ({ src })) }, gm.photos);
    const mode = makerMode();
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 216;
    thumbCanvas.height = Math.max(1, Math.round(216 * canvas.height / canvas.width));
    thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumb = thumbCanvas.toDataURL('image/jpeg', 0.7);
    let preview = canvasJpeg(canvas, 0.88);
    if (preview.length > 900000) preview = canvasJpeg(canvas, 0.72);
    if (preview.length > 900000) preview = canvasJpeg(canvas, 0.55);
    d.headline = headline || d.headline;
    const photoUrls = (makerState.photos || []).map(p => canonPhotoUrl(p.src)).filter(Boolean);
    d.graphic = {
      layout: 'auto', autoFit: true, headlineSize: 105, watermark: true, custom: true, active: 0,
      photos: (photoUrls.length ? photoUrls : gm.photos).map(url => ({ url, zoom: 100, panX: 0, panY: 0 })),
      thumb,
      preview: preview.length <= 900000 ? preview : thumb,
      maker: gm.makerId,
      makerMode: mode,
      makerState,
    };
    const saved = await api('/api/fb/drafts/save', { method: 'POST', body: { id: d.id, headline: d.headline, body: d.body, graphic: d.graphic } });
    upsert(saved.draft);
    writeLocal();
    renderDrafts();
    closeHqMaker();
    toast('Graphic attached');
  } catch (err) {
    toast(err.message || 'Could not attach the graphic');
  }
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
      else if (act === 'edit-graphic') openAttachedGraphic(draftById(id));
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
      } else if (act === 'delphoto') {
        e.preventDefault();
        e.stopPropagation();
        await deleteDraftPhoto(id, b.dataset.img);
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
window.__exxStartNews = startNews;

async function boot() {
  for (const id of ['b-x4', 'b-x36', 'b-fb']) qs('#' + id)?.replaceChildren(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  ensureLink();
  const local = readLocal();
  try {
    let data = await fetchFb();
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
