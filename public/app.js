// exx.grok — front end (plain ES modules, built for Chrome).
import { openVideo } from './video.js';

const $ = s => document.querySelector(s);
const SRC_RGB = {
  'Fox News': '29 78 216', 'CNN': '220 38 38', 'ABC News': '234 88 12', 'NBC News': '147 51 234', 'The Independent': '225 29 72',
  'Axios': '13 148 136', 'The Hill': '2 132 199', 'Associated Press': '202 138 4',
  'Fox Politics': '29 78 216', 'NBC Politics': '147 51 234', 'ABC Politics': '234 88 12', 'CBS Politics': '1 80 170', 'Washington Post': '15 23 42', 'NPR Politics': '198 40 40',
  'BBC World': '187 0 0', 'Fox World': '29 78 216', 'NBC World': '147 51 234', 'ABC World': '234 88 12', 'CBS World': '1 80 170', 'Sky News': '15 23 42', 'Al Jazeera': '185 28 28', 'Reuters': '255 128 0',
  '@EricLDaugh': '59 130 246', '@LeadingReport': '234 88 12', '@CollinRugg': '16 185 129', '@Breaking911': '220 38 38', '@NickSortor': '168 85 247', '@nicksortor': '168 85 247',
};
const TONE = { nat: '11 42 91', loc: '191 87 0', pol: '75 31 111', int: '139 26 26', x: '100 116 139', fb: '24 119 242', ig: '225 48 108' };
const NAT_SOURCES = ['All', 'Fox News', 'CNN', 'ABC News', 'NBC News', 'The Independent', 'Axios', 'The Hill', 'Associated Press'];

const S = { posted: {}, status: null, feeds: null, q: '', natSrc: 'All', drafts: new Map(), cards: new Map(), sel: null, lastUpdated: 0 };
export const POSTED_ACCOUNTS = ['APN', 'TP', 'CR', 'CK'];
window.__exx = S; // handy for debugging in DevTools

// ---------- helpers ----------
export async function api(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const opts = { method, headers: { 'X-EXX-App': '1', ...headers } };
  if (body !== undefined) {
    if (body instanceof Blob || body instanceof ArrayBuffer) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(path, { ...opts, cache: 'no-store', credentials: 'same-origin', redirect: 'follow' });
  const ct = r.headers.get('content-type') || '';
  if (r.redirected && /\/login(?:\?|$)/.test(r.url) || ct.includes('text/html')) {
    location.href = '/login';
    throw new Error('Login required');
  }
  if (raw) { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status); return r; }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'HTTP ' + r.status); e.code = d.code || r.status; e.queue = d.queue; throw e; }
  return d;
}
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
export function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms); }
const fmtNum = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K' : String(n);
function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return d.toDateString() === now.toDateString() ? time : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + time;
}
function ago(ts) { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago'; }
// X counts most Latin text as 1, CJK/emoji as 2, and any URL as 23.
export function xLength(t) {
  let n = 0;
  const s = t.replace(/https?:\/\/\S+/g, () => { n += 23; return ''; });
  for (const ch of s) { const c = ch.codePointAt(0); n += (c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247)) ? 1 : 2; }
  return n;
}
const imgUrl = u => '/api/img?u=' + encodeURIComponent(u);

// ---------- status / notices ----------
function renderStatus() {
  const s = S.status;
  const k = $('#keys'); k.replaceChildren(
    h('span', { class: 'key' + (s.keys.ai ? ' on' : ''), title: s.keys.ai ? 'AI writing on (' + s.model + ')' : 'AI key missing' }, 'AI'),
    h('span', { class: 'key' + (s.keys.xRead ? ' on' : ''), title: s.keys.xRead ? 'X trends on' : 'X read keys missing' }, 'X'),
    s.publish === false ? h('span', { class: 'key', title: 'Posting to X is off on this shared version' }, 'Publish off') :
    h('span', { class: 'key' + (s.keys.xPost ? ' on' : ''), title: s.keys.xPost ? (s.dryRun ? 'Publish in DRY RUN' : 'Publishing on') : 'X posting keys missing' }, s.dryRun ? 'Publish (dry run)' : 'Publish'));
  $('#notices').replaceChildren(...s.notices.map(n => h('div', { class: 'notice ' + n.level }, n.text)));
  $('#pubUser').textContent = '@' + s.username;
  const lo = $('#logout'); if (lo) lo.hidden = !s.auth;
}

// ---------- top 5 ----------
function renderTop() {
  if (!$('#top')) return;
  const f = S.feeds;
  $('#topNote').textContent = f.topLive ? `Ranked by likes + reposts + replies over the last 7 days (${f.topScanned} posts checked).`
    : f.topError && f.topError !== 'NO_KEYS' ? 'Could not load live posts: ' + f.topError + ' Showing the Nov 23 snapshot.' : 'Snapshot from Nov 23. Add X keys to make this live.';
  $('#top').replaceChildren(...f.top.map((p, i) => h('article', { class: 'top-card' },
    h('div', { class: 'row' }, h('span', { class: 'rank' }, '#' + (i + 1)), h('span', { class: 'pill', style: { '--c': TONE.nat } }, '@' + (S.status?.username || 'EXXAlerts'))),
    h('div', { class: 'muted small' }, fmtTime(p.ts)),
    h('div', { class: 'txt', title: p.text }, p.text),
    h('div', { class: 'stats' }, ...[['likes', p.likes], ['reposts', p.reposts], ['replies', p.replies], ['views', p.views]].filter(([, v]) => v != null).map(([l, v]) => h('span', { class: 'stat' }, h('b', {}, fmtNum(v)), ' ' + l))),
    h('a', { href: p.url, target: '_blank', rel: 'noreferrer', class: 'small' }, 'View on X ↗'))));
}

// ---------- trending ----------
const TREND_PLATFORMS = ['x', 'facebook', 'instagram'];

function trendTone(platform) { return platform === 'facebook' ? TONE.fb : platform === 'instagram' ? TONE.ig : TONE.x; }

function trendRowOf(it) {
  let c = S.cards.get(it.id);
  if (!c) { c = { item: it, el: buildTrendRow(it) }; S.cards.set(it.id, c); }
  else c.item = it;
  return c.el;
}

function buildTrendRow(it) {
  const tone = trendTone(it.platform);
  const meta = [it.why, it.volume].filter(Boolean).join(' · ') || 'No official count';
  const el = h('article', { class: 'trend-row', tabindex: '0', 'data-id': it.id, style: { '--tone': tone }, onfocusin: () => select(it.id, false) },
    h('div', { class: 'trend-line' },
      h('span', { class: 'rank' }, String(it.rank)),
      h('span', { class: 'topic', title: it.summary || it.title }, it.title),
      postedMarksEl(),
      h('span', { class: 'meta muted small', title: meta }, meta),
      h('a', { class: 'trend-view', href: it.url, target: '_blank', rel: 'noreferrer' }, 'View'),
      h('button', { class: 'btn btn-tone gen-short', title: 'Generate short post', onclick: () => generate(it.id, 'short') }, 'Short'),
      h('button', { class: 'btn btn-tone gen-long', title: 'Generate long post', onclick: () => generate(it.id, 'long') }, 'Long'),
      postedBtn(it)),
    h('div', { class: 'editor', hidden: true }));
  return el;
}

function renderTrending() {
  const tr = S.feeds?.trending;
  const err = S.feeds?.trendError;
  const note = $('#trendUpdated');
  if (!tr && !err) {
    if (note) note.textContent = 'Loading trending topics…';
    return;
  }
  if (note) note.textContent = tr?.updated ? ('Updated ' + ago(tr.updated)) : '';
  for (const plat of TREND_PLATFORMS) {
    const col = tr?.[plat] || {};
    const items = (col.items || []).filter(it => {
      const q = S.q.trim().toLowerCase();
      return !q || `${it.title} ${it.why || ''} ${it.summary || ''} ${it.volume || ''}`.toLowerCase().includes(q);
    });
    const body = $('#b-trend-' + plat);
    const src = $('#src-trend-' + plat);
    const count = $('#n-trend-' + plat);
    if (count) count.textContent = items.length;
    if (src) {
      src.textContent = col.source || '';
      src.title = col.sourceNote || col.error || col.source || '';
    }
    if (!body) continue;
    if (!items.length) {
      const empty = S.q ? 'No trending topics match your filter.' : (col.error || 'No trending topics right now.');
      body.replaceChildren(h('div', { class: 'trend-empty' }, empty));
      continue;
    }
    body.replaceChildren(
      h('div', { class: 'trend-list' }, ...items.filter((_, i) => i < 5).map(trendRowOf)),
      h('div', { class: 'trend-list' }, ...items.filter((_, i) => i >= 5).map(trendRowOf)));
  }
}

// ---------- columns ----------

function matches(it) {
  const q = S.q.trim().toLowerCase();
  return !q || `${it.title} ${it.summary || ''} ${it.src} ${it.loc || ''}`.toLowerCase().includes(q);
}
function renderChips() {
  $('#srcChips').replaceChildren(...NAT_SOURCES.map(s => h('button', {
    class: 'chip' + (S.natSrc === s ? ' active' : ''), style: { '--c': SRC_RGB[s] || TONE.nat },
    onclick: () => { S.natSrc = s; renderChips(); renderColumns(); },
  }, s === 'All' ? 'All national' : s)));
}
function renderColumns(only) {
  const f = S.feeds; if (!f) return;
  const want = col => !only || only === col;
  if (want('nat')) {
    const nat = f.national.filter(i => (S.natSrc === 'All' || i.src === S.natSrc) && matches(i));
    fill('nat', nat);
    const down = Object.entries(f.nationalStatus || {}).filter(([, v]) => !v.ok).map(([k]) => k);
    $('#m-nat').textContent = down.length ? `Couldn't reach: ${down.join(', ')}. They'll be retried on the next refresh.` : '';
  }
  if (want('loc')) {
    fill('loc', f.local.filter(matches));
    $('#m-loc').textContent = f.localError || (f.localMode === 'keywords' ? 'Picked by keywords. Add an AI key for smarter picks based on what does well on your account.' : '');
  }
  if (want('pol')) {
    fill('pol', (f.political || []).filter(matches));
    const pdown = Object.entries(f.politicalStatus || {}).filter(([, v]) => !v.ok).map(([k]) => k);
    $('#m-pol').textContent = f.politicalError || (pdown.length ? `Couldn't reach: ${pdown.join(', ')}. They'll be retried on the next refresh.` : '');
  }
  if (want('int')) {
    fill('int', (f.international || []).filter(matches));
    const idown = Object.entries(f.internationalStatus || {}).filter(([, v]) => !v.ok).map(([k]) => k);
    $('#m-int').textContent = f.internationalError || (idown.length ? `Couldn't reach: ${idown.join(', ')}. They'll be retried on the next refresh.` : '');
  }
}
function fill(col, items, opts = {}) {
  const body = $('#b-' + col);
  const top = body.scrollTop;
  $('#n-' + col).textContent = items.length;
  if (!items.length) { body.replaceChildren(h('div', { class: 'empty' }, S.q ? 'No stories match your filter.' : col === 'x' && S.feeds.xError ? 'Nothing to show yet.' : 'No stories yet.')); return; }
  // X box: newest first, laid out in 2-high columns left to right (CSS grid-auto-flow: column).
  const list = col === 'x' ? [...items].sort((a, b) => (b.ts || 0) - (a.ts || 0)) : items;
  const els = list.map(it => {
    let c = S.cards.get(it.id);
    if (!c) { c = { item: it, el: buildCard(it, col) }; S.cards.set(it.id, c); }
    else c.item = it;
    return c.el;
  });
  body.replaceChildren(...els); // keeps existing card elements (and open drafts) intact
  if (opts.horizontal) body.scrollLeft = 0; // newest stays at the left
  else body.scrollTop = top;
}

const io = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); loadPic(e.target); }
}, { rootMargin: '400px 0px' });
async function loadPic(el) {
  const c = S.cards.get(el.dataset.id); if (!c) return;
  const it = c.item;
  let src = it.image;
  if (!src) {
    try { const m = await api('/api/meta?url=' + encodeURIComponent(it.pubUrl || it.url) + '&title=' + encodeURIComponent(it.title || '') + '&src=' + encodeURIComponent(it.src || '')); src = m.image; if (m.url) it.realUrl = m.url; if (!it.summary && m.description) { it.summary = m.description; const s = el.querySelector('.sum'); if (s) s.textContent = m.description; } }
    catch { /* ignore */ }
  }
  const pic = el.querySelector('.pic');
  if (!src) { pic.remove(); return; }
  it.image = src;
  const img = pic.querySelector('img');
  img.onload = () => img.classList.add('ok');
  img.onerror = () => pic.remove();
  img.src = imgUrl(src);
}

function buildCard(it, col) {
  const tone = TONE[col];
  const isX = col === 'x';
  const el = h('article', { class: 'card', tabindex: '0', 'data-id': it.id, style: { '--tone': tone }, onfocusin: () => select(it.id, false) },
    isX ? null : h('div', { class: 'pic' }, h('img', { alt: '', loading: 'lazy', decoding: 'async' })),
    h('div', { class: 'meta' }, h('span', { class: 'pill', style: { '--c': SRC_RGB[it.src] || tone } }, it.src), h('span', {}, fmtTime(it.ts)), it.loc ? h('span', {}, '· ' + it.loc) : null,
      it.video ? h('span', { title: 'Footage likely exists' }, '· 🎥 video likely') : null,
      postedMarksEl()),
    isX ? h('div', { class: 'x-text' }, it.title) : h('div', { class: 'title' }, it.title),
    !isX ? h('div', { class: 'sum' }, it.summary || '') : null,
    it.why ? h('div', { class: 'why' }, 'Why it fits: ' + it.why) : null,
    isX && it.metrics ? h('div', { class: 'stats', style: { marginTop: '6px' } }, ...[['likes', it.metrics.like_count], ['reposts', it.metrics.retweet_count], ['views', it.metrics.impression_count]].filter(([, v]) => v != null).map(([l, v]) => h('span', { class: 'stat' }, h('b', {}, fmtNum(v)), ' ' + l))) : null,
    h('div', { class: 'links' }, h('a', { href: it.url, target: '_blank', rel: 'noreferrer' }, isX ? 'Open on X ↗' : 'Open source ↗')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn btn-tone gen-short', onclick: () => generate(it.id, 'short') }, 'Generate short post'),
      h('button', { class: 'btn btn-tone gen-long', onclick: () => generate(it.id, 'long') }, 'Generate long post'),
      postedBtn(it)),
    h('div', { class: 'editor', hidden: true }));
  if (!isX) io.observe(el);
  return el;
}

// ---------- shared "Posted" marks (so coworkers don't post the same story) ----------
const postedItems = new Map();
const normTitle = t => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
function postedMarksEl() { return h('span', { class: 'posted-marks', hidden: true }); }
function accountsFromMark(m) {
  if (!m || typeof m !== 'object') return [];
  const have = new Set();
  const add = a => { const u = String(a || '').toUpperCase(); if (POSTED_ACCOUNTS.includes(u)) have.add(u); };
  if (Array.isArray(m.postedAccounts)) m.postedAccounts.forEach(add);
  if (Array.isArray(m.accounts)) m.accounts.forEach(add);
  else if (m.accounts && typeof m.accounts === 'object') Object.keys(m.accounts).forEach(add);
  add(m.account);
  return POSTED_ACCOUNTS.filter(a => have.has(a));
}
function markOf(it) {
  if (!it) return null;
  if (S.posted[it.id]) return S.posted[it.id];
  const n = normTitle(it.title);
  return n ? Object.values(S.posted).find(m => m && normTitle(m.title) === n) || null : null;
}
function accountsOf(it) {
  const have = new Set(accountsFromMark(markOf(it)));
  for (const a of (Array.isArray(it?.postedAccounts) ? it.postedAccounts : [])) {
    const u = String(a || '').toUpperCase();
    if (POSTED_ACCOUNTS.includes(u)) have.add(u);
  }
  return POSTED_ACCOUNTS.filter(a => have.has(a));
}
function paintPosted(btn, it) {
  const m = markOf(it);
  const accts = accountsOf(it);
  const on = !!(m || accts.length);
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  btn.setAttribute('aria-haspopup', 'menu');
  btn.textContent = on ? 'Posted ✓' : 'Posted';
  btn.title = on
    ? `Posted${accts.length ? ' to ' + accts.join(', ') : ''}. Click to mark APN, TP, CR, or CK.`
    : 'Mark as posted to APN, TP, CR, or CK so coworkers know it is taken';
}
function paintMarks(el, it) {
  const box = el?.querySelector('.posted-marks');
  if (!box) return;
  const accts = accountsOf(it);
  const legacy = !!(markOf(it) && !accountsFromMark(markOf(it)).length);
  if (!accts.length && !legacy) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  box.replaceChildren(...(legacy && !accts.length
    ? [h('span', { class: 'posted-badge posted-badge-legacy', title: 'Marked posted' }, h('span', { class: 'tick' }, '✓'), ' Posted')]
    : accts.map(a => h('span', { class: 'posted-badge', 'data-acct': a, title: 'Posted to ' + a }, h('span', { class: 'tick' }, '✓'), ' ' + a))));
}
export function postedBtn(it) {
  postedItems.set(it.id, it);
  const b = h('button', { class: 'btn posted-btn', type: 'button', onclick: e => { e.stopPropagation(); openPostedMenu(it, e.currentTarget); } }, 'Posted');
  paintPosted(b, it);
  return b;
}
export function paintAllPosted() {
  for (const c of S.cards.values()) {
    if (!c.el) continue;
    c.el.querySelectorAll('.posted-btn').forEach(b => paintPosted(b, c.item));
    paintMarks(c.el, c.item);
  }
  for (const el of document.querySelectorAll('[data-id]')) {
    const it = postedItems.get(el.dataset.id) || S.cards.get(el.dataset.id)?.item;
    if (!it) continue;
    el.querySelectorAll('.posted-btn').forEach(b => paintPosted(b, it));
    paintMarks(el, it);
  }
  paintPostedMenu();
  document.dispatchEvent(new CustomEvent('exx-posted'));
}
async function loadPosted() {
  try { const r = await api('/api/posted'); S.posted = r.marks || {}; paintAllPosted(); } catch { /* keep the last copy */ }
}
function relatedPostedIds(it) {
  const n = normTitle(it.title);
  return Object.entries(S.posted).filter(([k, v]) => k === it.id || (n && v && normTitle(v.title) === n)).map(([k]) => k);
}
function ensurePostedMenu() {
  let menu = document.getElementById('postedAcctMenu');
  if (menu) return menu;
  menu = h('div', { id: 'postedAcctMenu', class: 'posted-acct-menu', hidden: true, role: 'menu', 'aria-label': 'Posted accounts' },
    ...POSTED_ACCOUNTS.map(a => h('button', { type: 'button', class: 'posted-acct-opt', role: 'menuitemcheckbox', 'data-acct': a },
      h('span', { class: 'tick' }, '✓'), ' ' + a)));
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-acct]');
    if (!b || !menu._item) return;
    e.stopPropagation();
    togglePostedAccount(menu._item, b.dataset.acct);
  });
  document.body.append(menu);
  document.addEventListener('click', e => { if (!e.target.closest('#postedAcctMenu') && !e.target.closest('.posted-btn')) closePostedMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePostedMenu(); });
  window.addEventListener('resize', closePostedMenu);
  document.addEventListener('scroll', closePostedMenu, true);
  return menu;
}
function closePostedMenu() {
  const menu = document.getElementById('postedAcctMenu');
  if (!menu) return;
  menu.hidden = true;
  menu._item = null;
  menu._btn = null;
  document.querySelectorAll('.posted-btn[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
function paintPostedMenu() {
  const menu = document.getElementById('postedAcctMenu');
  if (!menu || menu.hidden || !menu._item) return;
  const on = new Set(accountsOf(menu._item));
  menu.querySelectorAll('[data-acct]').forEach(b => {
    const checked = on.has(b.dataset.acct);
    b.classList.toggle('on', checked);
    b.setAttribute('aria-checked', checked ? 'true' : 'false');
  });
}
function openPostedMenu(it, btn) {
  postedItems.set(it.id, it);
  const menu = ensurePostedMenu();
  if (!menu.hidden && menu._btn === btn) { closePostedMenu(); return; }
  menu._item = it;
  menu._btn = btn;
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  paintPostedMenu();
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth || 148;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  const top = Math.min(r.bottom + 6, window.innerHeight - (menu.offsetHeight || 160) - 8);
  menu.style.left = left + 'px';
  menu.style.top = Math.max(8, top) + 'px';
}
async function togglePostedAccount(it, account) {
  if (!it || !POSTED_ACCOUNTS.includes(account)) return;
  const on = accountsOf(it).includes(account);
  const ids = on ? [...new Set([it.id, ...relatedPostedIds(it)])] : [it.id];
  const prev = S.posted;
  S.posted = { ...S.posted };
  const cur = { ...(S.posted[it.id] || markOf(it) || { at: Date.now(), title: it.title, accounts: {} }) };
  const accounts = { ...(typeof cur.accounts === 'object' && !Array.isArray(cur.accounts) ? cur.accounts : {}) };
  for (const a of accountsFromMark(cur)) accounts[a] = accounts[a] || cur.at || Date.now();
  if (on) delete accounts[account]; else accounts[account] = Date.now();
  const list = POSTED_ACCOUNTS.filter(a => accounts[a]);
  if (on) {
    for (const k of ids) {
      const m = S.posted[k];
      if (!m) continue;
      const nextAcc = { ...(typeof m.accounts === 'object' && !Array.isArray(m.accounts) ? m.accounts : {}) };
      for (const a of accountsFromMark(m)) nextAcc[a] = nextAcc[a] || m.at || Date.now();
      delete nextAcc[account];
      const nextList = POSTED_ACCOUNTS.filter(a => nextAcc[a]);
      if (!nextList.length) delete S.posted[k];
      else S.posted[k] = { ...m, accounts: nextAcc, postedAccounts: nextList, legacy: false };
    }
  } else {
    S.posted[it.id] = { at: Date.now(), title: it.title, accounts, postedAccounts: list, legacy: false };
  }
  paintAllPosted();
  try {
    for (const k of ids) await api('/api/posted', { method: 'POST', body: { id: k, title: it.title, account, posted: !on } });
    await loadPosted();
  } catch (e) { S.posted = prev; paintAllPosted(); toast('Could not save Posted: ' + e.message); }
}

// ---------- drafts ----------
function draftOf(id) { if (!S.drafts.has(id)) S.drafts.set(id, { mode: '', text: '', orig: '', media: null }); return S.drafts.get(id); }

async function generate(id, mode) {
  const c = S.cards.get(id); if (!c) return;
  const d = draftOf(id);
  const btn = c.el.querySelector(mode === 'short' ? '.gen-short' : '.gen-long');
  c.el.querySelectorAll('.gen-short,.gen-long').forEach(b => b.classList.toggle('active', b === btn));
  if (!S.status.keys.ai) {
    d.mode = mode; if (!d.text) d.text = d.orig = '';
    renderEditor(id, 'AI key missing: add AI_API_KEY to .env and restart to generate drafts. You can still type your own post here.');
    return;
  }
  btn.classList.add('busy');
  try {
    const r = await api('/api/generate', { method: 'POST', body: { item: c.item, mode } });
    Object.assign(d, { mode, text: r.text, orig: r.text });
    renderEditor(id, r.thin ? 'The article was blocked or thin, so this was written from the headline only. Double-check the facts.' : r.overlap >= 5 ? 'Heads up: this still shares some wording with the headline.' : '');
    c.el.querySelector('textarea')?.focus();
  } catch (e) { d.mode = d.mode || mode; renderEditor(id, 'Could not generate: ' + e.message, true); }
  finally { btn.classList.remove('busy'); }
}

function renderEditor(id, note = '', isErr = false) {
  const c = S.cards.get(id); const d = draftOf(id); const box = c.el.querySelector('.editor');
  box.hidden = false;
  const limit = 280;
  const ta = h('textarea', { rows: d.mode === 'long' ? 11 : 4, spellcheck: 'true', placeholder: 'Write or edit your post…' });
  ta.value = d.text;
  const counter = h('div', { class: 'counter' });
  const upd = () => {
    d.text = ta.value; const n = xLength(ta.value);
    counter.className = 'counter' + (n > limit && d.mode === 'short' ? ' over' : '');
    counter.replaceChildren(h('span', {}, `${n} / ${limit}`), h('span', {}, n > limit ? (d.mode === 'short' ? 'Too long for a standard post' : 'Over 280: needs X Premium on @' + S.status.username) : ''));
    pubBtn.disabled = !ta.value.trim() || (n > limit && d.mode === 'short');
  };
  ta.addEventListener('input', upd);
  const canPub = !(S.status && S.status.publish === false);
  ta.addEventListener('keydown', e => { if (canPub && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); openPublish(id); } });
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm' });
  file.addEventListener('change', () => { const f = file.files[0]; if (f) setMedia(id, f); });
  const preview = h('div', { class: 'preview' });
  if (d.media) preview.append(d.media.kind === 'video' ? h('video', { src: d.media.url, controls: true, playsinline: true }) : h('img', { src: d.media.url, alt: d.media.name }),
    h('button', { class: 'btn btn-ghost rm', onclick: () => { URL.revokeObjectURL(d.media.url); d.media = null; renderEditor(id); } }, 'Remove'),
    h('div', { class: 'small muted' }, `${d.media.name} · ${(d.media.file.size / 1048576).toFixed(1)} MB`));
  const pubBtn = h('button', { class: 'btn btn-strong', onclick: () => openPublish(id), title: 'Publish (Ctrl+Enter)' }, 'Publish');
  box.replaceChildren(
    ta, counter,
    canPub ? h('div', { class: 'attach' }, h('span', { class: 'muted' }, 'Attach photo or video:'), file) : '',
    preview,
    h('div', { class: 'actions' },
      canPub ? pubBtn : '',
      h('button', { class: 'btn btn-tone', onclick: async () => { try { await navigator.clipboard.writeText(ta.value); toast('Copied'); } catch { toast('Copy blocked, select the text instead'); } } }, 'Copy'),
      h('button', { class: 'btn btn-tone', onclick: () => { d.text = d.orig; renderEditor(id); }, disabled: !d.orig }, 'Reset draft'),
      h('button', { class: 'btn btn-tone', onclick: () => openVideo(S.cards.get(id).item, d, { api, toast, imgUrl, setMedia: f => setMedia(id, f), status: S.status }) }, 'Generate Video'),
      h('button', { class: 'btn btn-ghost', onclick: () => generate(id, d.mode || 'short'), disabled: !S.status.keys.ai, title: 'Write a fresh version' }, 'Regenerate')),
    note ? h('div', { class: 'note' + (isErr ? ' err' : '') }, note) : null);
  upd();
}

function setMedia(id, f) {
  const d = draftOf(id);
  if (d.media) URL.revokeObjectURL(d.media.url);
  d.media = { file: f, url: URL.createObjectURL(f), kind: f.type.startsWith('video') ? 'video' : 'image', name: f.name || 'video' };
  renderEditor(id, f.type === 'video/webm' ? 'WebM video: X needs MP4. The app will convert it when you publish if ffmpeg is installed.' : '');
}

// ---------- publish ----------
let pubCtx = null;
function openPublish(id) {
  if (S.status && S.status.publish === false) return toast('Posting to X is off on this shared version. Use Copy instead.');
  const d = draftOf(id); const text = d.text.trim();
  if (!text) return toast('Write something first');
  pubCtx = { id };
  $('#pubText').textContent = text;
  const n = xLength(text);
  $('#pubMeta').textContent = `${n} characters${d.media ? ' · with ' + d.media.kind + ': ' + d.media.name : ' · no media'}`;
  $('#pubMedia').replaceChildren(d.media ? (d.media.kind === 'video' ? h('video', { src: d.media.url, controls: true }) : h('img', { src: d.media.url, alt: '' })) : '');
  const warns = [];
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|news|tv|co)\b/i.test(text)) warns.push('This post contains a link. X bills posts with a URL at $0.20 instead of $0.015.');
  if (n > 280) warns.push('Over 280 characters: this only works if @' + S.status.username + ' has X Premium.');
  if (!S.status.keys.xPost && !S.status.dryRun) warns.push('Publishing is off: add the four X OAuth 1.0a keys to .env and restart.');
  $('#pubWarn').hidden = !warns.length; $('#pubWarn').textContent = warns.join(' ');
  $('#pubStatus').textContent = S.status.dryRun ? 'DRY RUN: nothing will actually be posted.' : '';
  $('#pubGo').disabled = !S.status.keys.xPost && !S.status.dryRun;
  $('#pubGo').textContent = S.status.dryRun ? 'Test post (dry run)' : 'Post to X';
  $('#publishDlg').showModal();
}
$('#pubGo').addEventListener('click', async e => {
  e.preventDefault();
  const id = pubCtx?.id; if (!id) return;
  const d = draftOf(id); const go = $('#pubGo'); const st = $('#pubStatus');
  go.classList.add('busy');
  try {
    const media_ids = [];
    if (d.media) {
      let file = d.media.file;
      if (file.type === 'video/webm') { st.textContent = 'Converting video to MP4…'; const r = await api('/api/convert', { method: 'POST', body: file, headers: { 'Content-Type': 'video/webm' }, raw: true }); file = new File([await r.blob()], 'video.mp4', { type: 'video/mp4' }); }
      st.textContent = 'Uploading ' + d.media.kind + ' to X…';
      const up = await api('/api/upload', { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
      media_ids.push(up.media_id);
    }
    st.textContent = 'Posting…';
    const r = await api('/api/publish', { method: 'POST', body: { text: d.text.trim(), media_ids } });
    $('#publishDlg').close();
    if (r.dryRun) { toast('Dry run OK: the post was not sent'); return; }
    toast('Posted to @' + S.status.username, 4000);
    const c = S.cards.get(id); c.el.querySelector('.editor').append(h('div', { class: 'note' }, 'Posted ✓ ', h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, 'View on X ↗')));
  } catch (err) { st.textContent = 'Failed: ' + err.message; st.className = 'small note err'; }
  finally { go.classList.remove('busy'); }
});

// ---------- loading / refresh ----------
const COL_LABEL = { national: 'National', local: 'Local', political: 'Political', international: 'International', x: 'X feed', top: 'Top 5', trends: 'Trending' };
const COL_UPDATED_KEY = { national: 'national', local: 'local', political: 'political', international: 'international', x: 'x', top: 'top', trends: 'trends' };

async function loadFeeds() {
  const f = await api('/api/feeds');
  const changed = JSON.stringify(f.updated) !== JSON.stringify(S.feeds?.updated);
  S.feeds = f;
  if (changed || !S.lastUpdated) { renderTrending(); renderColumns(); }
  S.lastUpdated = Math.max(f.updated.news || 0, f.updated.x || 0, f.updated.trends || 0, f.updated.national || 0, f.updated.local || 0, f.updated.political || 0, f.updated.international || 0);
  renderUpdated();
  paintAllPosted();
}

function colStamp(col) {
  const u = S.feeds?.updated || {};
  return u[COL_UPDATED_KEY[col]] || (['national','local','political','international'].includes(col) ? u.news : 0) || 0;
}
function fmtUpdated(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
}
function refreshTitle(col) {
  const name = COL_LABEL[col] || col;
  const ts = colStamp(col);
  return ts ? `Refresh ${name} (updated ${fmtUpdated(ts)})` : `Refresh ${name}`;
}
function renderUpdated() {
  if (!S.feeds) return;
  const last = Math.max(S.feeds.updated.news || 0, S.feeds.updated.x || 0, S.feeds.updated.trends || 0, S.feeds.updated.national || 0, S.feeds.updated.local || 0, S.feeds.updated.political || 0, S.feeds.updated.international || 0, S.feeds.updated.top || 0);
  if (last) {
    const hm = fmtUpdated(last);
    const next = (S.feeds.updated.news || last) + (S.status?.refresh?.news || 10) * 60e3 - Date.now();
    const el = $('#updated');
    if (el) { el.textContent = `Updated ${hm}`; el.title = `Last automatic refresh ${ago(last)} · next in ${Math.max(0, Math.ceil(next / 60e3))}m`; }
  }
  document.querySelectorAll('.col-refresh').forEach(b => {
    if (['facebook', 'x4', 'x36'].includes(b.dataset.col)) return;
    if (!b.disabled) b.title = refreshTitle(b.dataset.col);
  });
}

// Re-render only the requested column, leaving other columns and their scroll position alone.
function applyColumn(col, f) {
  if (!S.feeds) S.feeds = f;
  else {
    S.feeds.updated = f.updated;
    if (col === 'national') { S.feeds.national = f.national; S.feeds.nationalStatus = f.nationalStatus; }
    else if (col === 'local') { S.feeds.local = f.local; S.feeds.localMode = f.localMode; S.feeds.localError = f.localError; }
    else if (col === 'political') { S.feeds.political = f.political; S.feeds.politicalStatus = f.politicalStatus; S.feeds.politicalError = f.politicalError; }
    else if (col === 'international') { S.feeds.international = f.international; S.feeds.internationalStatus = f.internationalStatus; S.feeds.internationalError = f.internationalError; }
    else if (col === 'x') { S.feeds.x = f.x; S.feeds.xError = f.xError; S.feeds.xErrors = f.xErrors; }
    else if (col === 'top') { S.feeds.top = f.top; S.feeds.topLive = f.topLive; S.feeds.topScanned = f.topScanned; S.feeds.topError = f.topError; }
    else if (col === 'trends') { S.feeds.trending = f.trending; S.feeds.trendError = f.trendError; }
  }
  if (col === 'top') renderTop();
  else if (col === 'trends') renderTrending();
  else if (col === 'national') renderColumns('nat');
  else if (col === 'local') renderColumns('loc');
  else if (col === 'political') renderColumns('pol');
  else if (col === 'international') renderColumns('int');
  else if (col === 'x') renderColumns('x');
  paintAllPosted();
  renderUpdated();
}

async function refreshCol(col) {
  const buttons = [...document.querySelectorAll(`.col-refresh[data-col="${col}"]`)];
  if (buttons.some(b => b.disabled)) return;
  buttons.forEach(b => { b.classList.add('spinning'); b.disabled = true; b.setAttribute('aria-busy', 'true'); b.title = `Refreshing ${COL_LABEL[col] || col}…`; });
  try {
    await api('/api/refresh?col=' + encodeURIComponent(col), { method: 'POST', body: { col } });
    const f = await api('/api/feeds');
    applyColumn(col, f);
    toast((COL_LABEL[col] || col) + ' refreshed');
  } catch (e) {
    toast('Refresh failed: ' + e.message);
    renderUpdated();
  } finally {
    buttons.forEach(b => { b.classList.remove('spinning'); b.disabled = false; b.removeAttribute('aria-busy'); b.title = refreshTitle(col); });
  }
}

function refreshFocused() {
  const el = S.sel ? S.cards.get(S.sel)?.el : document.activeElement;
  const host = el?.closest?.('[id^="col-"], #trending, #x4');
  const map = { 'col-nat': 'national', 'col-loc': 'local', 'col-pol': 'political', 'col-int': 'international', 'col-x36': 'x36', 'x4': 'x4', 'col-fb': 'facebook', trending: 'trends' };
  const col = map[host?.id];
  if (col === 'x4' || col === 'x36' || col === 'facebook') { window.__exxRefresh?.(col); return; }
  if (col) refreshCol(col);
}

// ---------- selection + shortcuts ----------
function select(id, scroll = true) {
  if (S.sel === id) return;
  S.cards.get(S.sel)?.el.classList.remove('sel');
  S.sel = id; const c = S.cards.get(id); if (!c) return;
  c.el.classList.add('sel'); if (scroll) { c.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); c.el.focus({ preventScroll: true }); }
}
function move(dir) {
  const cards = [...document.querySelectorAll('.col-body .card, .trend-row')];
  if (!cards.length) return;
  const cur = S.sel ? S.cards.get(S.sel)?.el : null;
  let i = cur ? cards.indexOf(cur) : -1;
  // stay inside the current column
  const colBody = cur?.parentElement;
  const list = colBody ? [...colBody.querySelectorAll('.card, .trend-row')] : cards;
  i = cur ? list.indexOf(cur) : -1;
  const next = list[Math.min(list.length - 1, Math.max(0, i + dir))];
  if (next) select(next.dataset.id);
}
document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if (document.querySelector('dialog[open]')) return;
  if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const inClip = !$('#clipView').hidden;
  const inMaker = document.body.classList.contains('maker-open');
  if (k === 'escape' && (inClip || inMaker)) { if (inMaker) setMakerOpen(''); else setClipOpen(false); return; }
  if (k === '/') { e.preventDefault(); if (inClip) setClipOpen(false); if (inMaker) setMakerOpen(''); $('#q').focus(); return; }
  if (k === '?') { $('#helpDlg').showModal(); return; }
  if (inClip || inMaker) return; // keep feed shortcuts inactive while Clip or a graphic maker is open
  if (k === 'r') refreshFocused();
  else if (['1', '2', '3', '4', '5'].includes(k)) { const col = ['nat', 'loc', 'pol', 'int', 'x36'][+k - 1]; const first = $('#b-' + col + ' .card'); $('#col-' + col)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); if (first && S.cards.get(first.dataset.id)) select(first.dataset.id); }
  else if (k === 'j') move(1); else if (k === 'k') move(-1);
  else if ((k === 's' || k === 'l') && S.sel) generate(S.sel, k === 's' ? 'short' : 'long');
  else if (k === 'v' && S.sel) { const d = draftOf(S.sel); openVideo(S.cards.get(S.sel).item, d, { api, toast, imgUrl, setMedia: f => setMedia(S.sel, f), status: S.status }); }
});
let qT; $('#q').addEventListener('input', e => {
  if (!$('#clipView').hidden) setClipOpen(false);
  if (document.body.classList.contains('maker-open')) setMakerOpen('');
  clearTimeout(qT); qT = setTimeout(() => { S.q = e.target.value; renderTrending(); renderColumns(); }, 120);
});
document.addEventListener('click', e => {
  const b = e.target.closest('.col-refresh');
  if (!b || ['facebook', 'x4', 'x36'].includes(b.dataset.col)) return;
  e.preventDefault();
  refreshCol(b.dataset.col);
});
$('#help').addEventListener('click', () => $('#helpDlg').showModal());

// ---------- light / dark theme ----------
function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}
function applyTheme(theme, persist) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.style.colorScheme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'light' ? '#f3f5f9' : '#000000');
  if (persist) {
    try { localStorage.setItem('exx-theme', t); } catch { /* private mode */ }
  }
  const btn = $('#themeToggle');
  if (btn) {
    const next = t === 'light' ? 'dark' : 'light';
    btn.setAttribute('aria-label', 'Switch to ' + next + ' mode');
    btn.title = 'Switch to ' + next + ' mode';
  }
}
applyTheme(currentTheme(), false);
$('#themeToggle')?.addEventListener('click', () => applyTheme(currentTheme() === 'light' ? 'dark' : 'light', true));

// ---------- PWA ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#install').hidden = false; });
$('#install').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#install').hidden = true; });
window.addEventListener('appinstalled', () => { $('#install').hidden = true; toast('Installed. Open it from your Chrome apps or desktop.'); });

// ---------- boot ----------
async function boot() {
  for (const col of ['nat', 'loc', 'pol', 'int']) $('#b-' + col).replaceChildren(...Array.from({ length: 3 }, () => h('div', { class: 'skeleton' })));
  for (const plat of TREND_PLATFORMS) $('#b-trend-' + plat)?.replaceChildren(h('div', { class: 'trend-empty muted' }, 'Loading…'));
  renderChips();
  try { S.status = await api('/api/status'); renderStatus(); }
  catch { $('#notices').replaceChildren(h('div', { class: 'notice' }, 'Cannot reach the app server. Is it running? Start it with "npm start" in the app folder.')); return; }
  try { await loadFeeds(); } catch (e) { toast('Could not load stories: ' + e.message); }
  if (new URLSearchParams(location.search).has('refresh')) refreshCol('national');
  setInterval(() => loadFeeds().catch(() => {}), 60e3); // server refreshes every N min; we pick it up
  loadPosted(); setInterval(loadPosted, 30e3); // coworkers' Posted marks
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadPosted(); });
  setInterval(renderUpdated, 30e3);
}
boot();

// ---------- video clipper ----------
const C = { meta: null, jobId: null, poll: null, ownBusy: false, autoStarted: new Set(), justFinished: false, ready: [] };

function setClipOpen(open) {
  if (open && makerId) setMakerOpen('');
  $('#clipView').hidden = !open;
  $('#feedView').hidden = open;
  const tab = $('#clipTab');
  tab.classList.toggle('active', open);
  tab.setAttribute('aria-pressed', open ? 'true' : 'false');
  if (open) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    ensureClipPoll();
    loadClipReady({ force: true });
    setTimeout(() => $('#clipUrl').focus(), 20);
  } else if (!C.ownBusy) {
    clipStopPoll();
  }
}
$('#clipTab').addEventListener('click', () => setClipOpen($('#clipView').hidden));
$('#clipBack').addEventListener('click', () => setClipOpen(false));
function goFeeds() {
  if (!$('#clipView').hidden) setClipOpen(false);
  if (makerId) setMakerOpen('');
}
$('#brandHome').addEventListener('click', goFeeds);
$('#brandHome').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && (makerId || !$('#clipView').hidden)) { e.preventDefault(); goFeeds(); }
});

// ---------- graphic makers (same-origin iframes) ----------
const MAKERS = { collinhq: 1, treyhq: 1, claytonhq: 1 };
const MAKER_ALIAS = { apn: 'treyhq', 'trending-politics': 'claytonhq' };

function rewriteMakerAlias() {
  const next = MAKER_ALIAS[location.hash.slice(1)];
  if (!next) return;
  history.replaceState(null, '', location.pathname + location.search + '#' + next);
}
let makerId = '';

function makerFrames() { return [...document.querySelectorAll('.maker-frame')]; }
let latestMakerSync = null;
function postMakerSync(win, payload) {
  if (!win || !payload) return;
  try { win.postMessage(payload, window.location.origin); } catch { /* iframe not ready */ }
}
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  if (event.data?.type === 'exx-maker-sync:v1') {
    if (!latestMakerSync || (event.data.ts || 0) >= (latestMakerSync.ts || 0)) {
      latestMakerSync = event.data;
      for (const frame of makerFrames()) {
        if (frame.contentWindow && frame.contentWindow !== event.source) postMakerSync(frame.contentWindow, event.data);
      }
    }
  } else if (event.data?.type === 'exx-maker-ready' && latestMakerSync) {
    postMakerSync(event.source, latestMakerSync);
  }
});
function pauseMakerFrame(frame) {
  try {
    frame.contentDocument?.querySelectorAll('video, audio').forEach(el => { try { el.pause(); } catch { /* still loading */ } });
  } catch { /* frame not ready */ }
}
function syncMakerHash(id) {
  const current = MAKERS[location.hash.slice(1)] ? location.hash.slice(1) : '';
  if (current === id) return;
  if (id) location.hash = id;
  else history.pushState(null, '', location.pathname + location.search);
}
function setMakerTabs(id) {
  document.querySelectorAll('.maker-tab').forEach(btn => {
    const on = (btn.dataset.maker || '') === id;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function setMakerOpen(id) {
  if (!MAKERS[id]) id = '';
  const open = !!id;
  if (id === makerId && document.body.classList.contains('maker-open') === open) return;
  if (open && !$('#clipView').hidden) setClipOpen(false);
  makerId = id;
  document.body.classList.toggle('maker-open', open);
  $('#makerView').hidden = !open;
  if (open) $('#feedView').hidden = true;
  else if ($('#clipView').hidden) $('#feedView').hidden = false;
  setMakerTabs(id);
  for (const frame of makerFrames()) {
    const on = frame.dataset.maker === id;
    if (!on) pauseMakerFrame(frame);
    frame.hidden = !on;
    const loaded = frame.getAttribute('src') === frame.dataset.src;
    if (on && !loaded) frame.src = frame.dataset.src;
    else if (on && loaded) postMakerSync(frame.contentWindow, latestMakerSync);
  }
  syncMakerHash(id);
  if (open) window.scrollTo({ top: 0, behavior: 'instant' });
}
document.querySelector('.maker-nav').addEventListener('click', e => {
  const btn = e.target.closest('.maker-tab');
  if (!btn) return;
  const id = btn.dataset.maker || '';
  if (!id) { goFeeds(); return; }
  setMakerOpen(makerId === id ? '' : id);
});
window.addEventListener('hashchange', () => {
  rewriteMakerAlias();
  const id = MAKERS[location.hash.slice(1)] ? location.hash.slice(1) : '';
  if (id !== makerId) setMakerOpen(id);
});
rewriteMakerAlias();
if (MAKERS[location.hash.slice(1)]) setMakerOpen(location.hash.slice(1));

function clipShowErr(msg) {
  const el = $('#clipErr');
  el.textContent = msg || '';
  el.hidden = !msg;
}
function clipStopPoll() { if (C.poll) { clearInterval(C.poll); C.poll = null; } }
function ensureClipPoll() {
  if (C.poll) return;
  C.poll = setInterval(tickClipProgress, 750);
  tickClipProgress();
}

function clipSetOwnBusy(busy) {
  C.ownBusy = !!busy;
  $('#clipGo').classList.toggle('busy', !!busy);
  $('#clipCancel').hidden = !busy;
  if (busy) $('#clipGo').disabled = true;
}

function clipAutoOn() {
  const el = $('#clipAutoDl');
  if (!el) return true;
  return el.checked;
}

function startMp4Download(url, filename) {
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', filename || 'clip.mp4');
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function renderClipReady(clips) {
  C.ready = Array.isArray(clips) ? clips : [];
  const list = $('#clipReadyList');
  const empty = $('#clipReadyEmpty');
  if (!list) return;
  list.replaceChildren();
  if (!C.ready.length) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;
  for (const c of C.ready) {
    const thumb = c.thumbnail
      ? h('img', { class: 'clip-ready-thumb', alt: '', src: imgUrl(c.thumbnail) })
      : h('div', { class: 'clip-ready-ph' }, 'MP4');
    if (thumb.tagName === 'IMG') thumb.onerror = () => { thumb.replaceWith(h('div', { class: 'clip-ready-ph' }, 'MP4')); };
    const size = c.size ? `${(c.size / 1048576).toFixed(1)} MB` : '';
    const res = c.resolution ? (c.width && c.height ? `${c.resolution} (${c.width}×${c.height})` : c.resolution) : '';
    const len = c.durationText ? `Length ${c.durationText}` : '';
    const meta = [len, res, size].filter(Boolean).join(' · ');
    const a = h('a', {
      class: 'btn btn-strong clip-dl',
      href: c.downloadUrl,
      download: c.filename || 'clip.mp4',
      rel: 'noopener',
    }, '⤓ Download');
    a.addEventListener('click', ev => {
      ev.preventDefault();
      startMp4Download(c.downloadUrl, c.filename || 'clip.mp4');
    });
    list.append(h('article', { class: 'clip-ready-item', 'data-id': c.id },
      thumb,
      h('div', { class: 'clip-ready-info' },
        h('div', { class: 'clip-ready-title' }, c.title || c.filename || 'Clip'),
        meta ? h('div', { class: 'clip-ready-meta' }, meta) : '',
        h('div', { class: 'clip-ready-exp' }, c.remainingText ? `Expires in ${c.remainingText.replace(/ left$/, '')}` : 'Expires soon'),
      ),
      a,
    ));
  }
}

let lastReadyAt = 0;
let readyInflight = null;
async function loadClipReady({ autoId, force } = {}) {
  const now = Date.now();
  if (!autoId && !force && now - lastReadyAt < 4000 && C.ready) {
    // still refresh expiry labels from the last payload if we have one
    if (C.ready.length) renderClipReady(C.ready.map(c => {
      const remainingMs = Math.max(0, (c.expiresAt || 0) - now);
      return { ...c, remainingMs, remainingText: remainingMs <= 0 ? 'Expiring now' : (remainingMs < 60000 ? `${Math.round(remainingMs/1000)}s left` : `${Math.floor(remainingMs/60000)}m ${Math.round((remainingMs/1000)%60)}s left`) };
    }));
    return;
  }
  if (readyInflight && !autoId && !force) return readyInflight;
  lastReadyAt = now;
  readyInflight = (async () => {
  try {
    const r = await api('/api/clip/ready');
    renderClipReady(r.clips || []);
    if (autoId && clipAutoOn()) {
      const c = C.ready.find(x => x.id === autoId);
      if (c && !C.autoStarted.has(autoId)) {
        C.autoStarted.add(autoId);
        startMp4Download(c.downloadUrl, c.filename || 'clip.mp4');
      }
    }
  } catch { /* list retries on the next poll */ }
  finally { readyInflight = null; }
  })();
  return readyInflight;
}

(function initClipAuto() {
  const el = $('#clipAutoDl');
  if (!el) return;
  const saved = localStorage.getItem('exx-clip-autodl');
  if (saved === '0') el.checked = false;
  else el.checked = true;
  el.addEventListener('change', () => localStorage.setItem('exx-clip-autodl', el.checked ? '1' : '0'));
})();

function paintClipBar(prog, { stage, eta, detail, ready, foreign } = {}) {
  const pct = Math.max(0, Math.min(100, Math.round(prog || 0)));
  $('#clipBarFill').style.width = pct + '%';
  $('#clipBarFill').classList.toggle('active', !ready && pct > 0 && pct < 100);
  $('#clipBar').setAttribute('aria-valuenow', String(pct));
  $('#clipStage').textContent = stage || (ready ? 'Ready for next clip' : 'Working…');
  const etaEl = $('#clipEta');
  etaEl.textContent = ready ? (eta || 'Ready for next clip') : (eta || '');
  etaEl.classList.toggle('ready', !!ready);
  if (detail) $('#clipProgText').textContent = detail;
  else if (ready) $('#clipProgText').textContent = 'Only one clip can run at a time. This bar shows download + encode progress and how long is left.';
  else if (foreign) $('#clipProgText').textContent = 'Another clip is running on this shared app. Prepare MP4 stays disabled until it finishes.';
  if (!C.ownBusy) $('#clipGo').disabled = !ready;
}

function stageLabel(j, { foreign } = {}) {
  const st = (j && (j.stage || j.status)) || '';
  if (foreign && (st === 'downloading' || st === 'inspecting' || st === 'starting' || st === 'encoding' || st === 'processing')) {
    return 'Another clip is in progress';
  }
  return ({
    starting: 'Starting…',
    inspecting: 'Inspecting video…',
    downloading: 'Downloading…',
    encoding: 'Encoding MP4…',
    processing: 'Encoding MP4…',
    done: 'Done',
    error: 'Failed',
  })[st] || (j?.detail ? j.detail.replace(/….*$/, '…') : 'Working…');
}

async function tickClipProgress() {
  try {
    if (C.jobId && C.ownBusy) {
      let j;
      try {
        j = await api('/api/clip/status?id=' + encodeURIComponent(C.jobId));
      } catch (err) {
        if (err.message && /not found|expired/i.test(err.message)) {
          C.jobId = null;
          clipSetOwnBusy(false);
          paintClipBar(0, { ready: true, stage: 'Ready for next clip' });
          if ($('#clipView').hidden) clipStopPoll();
          return;
        }
        throw err;
      }
      const eta = j.etaText || '';
      const extra = [j.speed, j.detail].filter(Boolean).join(' · ');
      paintClipBar(j.progress, { stage: stageLabel(j), eta, detail: extra, ready: j.status === 'done' });
      if (j.status === 'done') {
        const doneId = C.jobId;
        clipSetOwnBusy(false);
        C.justFinished = true;
        paintClipBar(100, { stage: 'Done', eta: 'Ready for next clip', detail: extra, ready: true });
        C.jobId = null;
        loadClipReady({ autoId: doneId });
        if ($('#clipView').hidden) clipStopPoll();
      } else if (j.status === 'error' || j.status === 'cancelled') {
        clipSetOwnBusy(false);
        C.jobId = null;
        if (j.status === 'cancelled') {
          paintClipBar(0, { ready: true, stage: 'Ready for next clip', eta: 'Ready for next clip', detail: 'Cancelled. Ready for next clip.' });
        } else {
          paintClipBar(j.progress || 0, { stage: 'Failed', ready: true, detail: j.error || 'Clip failed.' });
          clipShowErr(j.error || 'Clip failed.');
        }
        if ($('#clipView').hidden) clipStopPoll();
      }
    } else {
      const q = await api('/api/clip/status');
      if (q.busy && q.job) {
        const eta = q.job.etaText || '';
        const extra = [q.job.speed, q.job.detail].filter(Boolean).join(' · ');
        paintClipBar(q.job.progress, {
          stage: stageLabel(q.job, { foreign: true }),
          eta,
          detail: extra,
          foreign: true,
          ready: false,
        });
      } else if (!C.ownBusy) {
        paintClipBar(C.justFinished ? 100 : 0, {
          ready: true,
          stage: C.justFinished ? 'Done' : 'Ready for next clip',
          eta: 'Ready for next clip',
        });
        if (!$('#clipView').hidden) loadClipReady();
      }
    }
  } catch { /* keep last paint; next tick retries */ }
}

function renderClipMeta(info) {
  C.meta = info;
  const img = $('#clipThumb');
  if (info.thumbnail) {
    img.hidden = false;
    img.src = imgUrl(info.thumbnail);
    img.onerror = () => { img.hidden = true; };
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }
  $('#clipTitle').textContent = info.title || 'Video';
  const badges = [];
  if (info.resolution) badges.push(h('span', { class: 'clip-badge hi' }, info.resolution + (info.width && info.height ? ` (${info.width}×${info.height})` : '')));
  if (info.durationText) badges.push(h('span', { class: 'clip-badge' }, 'Duration: ' + info.durationText));
  if (info.extractor) badges.push(h('span', { class: 'clip-badge' }, info.extractor));
  $('#clipBadges').replaceChildren(...badges);

  const note = $('#clipLimitNote');
  if (info.tooLongForWhole) {
    note.textContent = `This video is ${info.durationText} (whole-video cap is 15:00). Enter Start and End times up to 10:00 to clip a section.`;
    note.hidden = false;
  } else {
    note.hidden = true;
  }
  $('#clipPreview').hidden = false;
  $('#clipStart').value = '0:00';
  $('#clipEnd').value = info.durationText || '';
  $('#clipResetTimes').hidden = !info.durationText;
}

$('#clipResetTimes').addEventListener('click', () => {
  if (!C.meta) return;
  $('#clipStart').value = '0:00';
  $('#clipEnd').value = C.meta.durationText || '';
});

$('#clipClear').addEventListener('click', () => {
  if (C.ownBusy) return;
  C.meta = null;
  C.jobId = null;
  $('#clipUrl').value = '';
  $('#clipStart').value = '';
  $('#clipEnd').value = '';
  $('#clipPreview').hidden = true;
  $('#clipResetTimes').hidden = true;
  clipShowErr('');
  paintClipBar(0, { ready: true, stage: 'Ready for next clip' });
  $('#clipUrl').focus();
});

$('#clipForm').addEventListener('submit', async e => {
  e.preventDefault();
  const url = $('#clipUrl').value.trim();
  if (!url) return;
  clipShowErr('');
  $('#clipFetch').classList.add('busy');
  $('#clipFetch').disabled = true;
  try {
    const info = await api('/api/clip/info', { method: 'POST', body: { url } });
    renderClipMeta(info);
  } catch (err) {
    $('#clipPreview').hidden = true;
    clipShowErr(err.message);
  } finally {
    $('#clipFetch').classList.remove('busy');
    $('#clipFetch').disabled = false;
  }
});

$('#clipGo').addEventListener('click', async () => {
  const url = $('#clipUrl').value.trim();
  if (!url) { clipShowErr('Paste a video URL first.'); $('#clipUrl').focus(); return; }
  clipShowErr('');
  C.justFinished = false;
  paintClipBar(2, { stage: 'Starting…', eta: 'Estimating time…', detail: 'Starting…' });
  clipSetOwnBusy(true);
  ensureClipPoll();
  try {
    const r = await api('/api/clip/start', {
      method: 'POST',
      body: { url, start: $('#clipStart').value.trim(), end: $('#clipEnd').value.trim() },
    });
    C.jobId = r.jobId;
    tickClipProgress();
  } catch (err) {
    clipSetOwnBusy(false);
    if (err.code === 429 || /already in progress|currently clipping/i.test(err.message || '')) {
      paintClipBar(err.queue?.job?.progress || 5, {
        stage: 'Another clip is in progress',
        eta: err.queue?.job?.etaText || '',
        foreign: true,
        ready: false,
        detail: err.message,
      });
    } else {
      paintClipBar(0, { ready: true, stage: 'Ready for next clip' });
      clipShowErr(err.message);
    }
  }
});

$('#clipCancel').addEventListener('click', async () => {
  if (!C.jobId || !C.ownBusy) return;
  const id = C.jobId;
  $('#clipCancel').disabled = true;
  await api('/api/clip/cancel', { method: 'POST', body: { id } }).catch(() => {});
  clipSetOwnBusy(false);
  C.jobId = null;
  $('#clipCancel').disabled = false;
  clipShowErr('');
  paintClipBar(0, { ready: true, stage: 'Ready for next clip', eta: 'Ready for next clip', detail: 'Cancelled. Ready for next clip.' });
  if ($('#clipView').hidden) clipStopPoll();
});

