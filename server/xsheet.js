// Read-only "Trey Story Inspo" sheet: X 4 Hours (top 3) and X 36 Hours (top 15).
// The dashboard never writes to the spreadsheet.
import fs from 'node:fs';
import path from 'node:path';
import { get } from './feeds.js';

const SHEET_ID = '1KiLtMpKOolQgCW152AJhrSbsAgPD6KsfDKlwtizFjJI';
export const TABS = {
  x4: { key: 'x4', name: 'X 4 Hours', take: 3, every: 60 * 60e3 },
  x36: { key: 'x36', name: 'X 36 Hours', take: 15, every: 120 * 60e3 },
};
const tabUrl = name => `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}`;

const state = {
  x4: { items: [], updated: 0, error: '' },
  x36: { items: [], updated: 0, error: '' },
};
let file = '';
const runs = {};

export function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim()));
}

export function compactStat(raw) {
  const n = Number(String(raw ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return String(raw ?? '').trim();
  const trim1 = v => v.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e6) return trim1(n / 1e6) + 'M';
  if (n >= 1000) return trim1(n / 1000) + 'K';
  return String(Math.round(n));
}

function handleOf(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  return t.startsWith('@') ? t : '@' + t.replace(/^@/, '');
}

export function rowsToItems(csv, take) {
  let text = String(csv || '').replace(/^\uFEFF/, '');
  const at = text.indexOf('"Rank"');
  if (at > 0) text = text.slice(at);
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = name => head.indexOf(name);
  const iRank = col('rank'), iImp = col('impressions'), iDate = col('date / time'), iLike = col('likes'), iAcct = col('x account'), iHead = col('headline'), iLink = col('link');
  if (iHead < 0 || iLink < 0) return [];
  const items = [];
  for (const r of rows.slice(1)) {
    const title = String(r[iHead] || '').trim();
    const url = String(r[iLink] || '').trim();
    if (!title || !/^https?:\/\//i.test(url)) continue;
    const rank = Number(String(r[iRank] ?? '').replace(/,/g, '')) || items.length + 1;
    const impressions = String(r[iImp] ?? '').trim();
    const likes = String(r[iLike] ?? '').trim();
    items.push({
      id: 'x|' + url,
      rank,
      impressions,
      impressionsCompact: compactStat(impressions),
      dateText: String(r[iDate] ?? '').trim(),
      likes,
      likesCompact: compactStat(likes),
      account: handleOf(r[iAcct]),
      title,
      url,
      kind: 'x',
      src: handleOf(r[iAcct]),
    });
  }
  items.sort((a, b) => a.rank - b.rank || 0);
  return items.slice(0, take);
}

function saveFile() {
  if (!file) return;
  try { fs.writeFileSync(file, JSON.stringify({ x4: state.x4, x36: state.x36 })); } catch { /* best effort */ }
}

export async function init(dataDir) {
  file = path.join(dataDir, 'xsheet.json');
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const k of ['x4', 'x36']) if (saved[k]?.items) state[k] = { items: saved[k].items, updated: saved[k].updated || 0, error: '' };
  } catch { /* first run */ }
}

async function pull(which) {
  const tab = TABS[which];
  if (!tab) throw new Error('unknown sheet');
  const r = await get(tabUrl(tab.name), { timeout: 20000, headers: { Accept: 'text/csv,*/*' } });
  if (!r.ok) throw new Error('Sheet HTTP ' + r.status);
  const text = String(r.data || '');
  if (!text.includes('Rank') || !text.includes('Headline')) throw new Error('Sheet did not return the expected columns');
  const items = rowsToItems(text, tab.take);
  if (!items.length) throw new Error('Sheet tab was empty');
  state[which] = { items, updated: Date.now(), error: '' };
  saveFile();
  console.log(new Date().toLocaleTimeString(), `${tab.name}: ${items.length} rows`);
  return state[which];
}

export function refresh(which) {
  const key = which === 'all' ? 'all' : which;
  if (runs[key]) return runs[key];
  const job = (async () => {
    if (which === 'all') {
      const out = await Promise.allSettled([pull('x4'), pull('x36')]);
      for (const [i, k] of ['x4', 'x36'].entries()) if (out[i].status === 'rejected') state[k].error = out[i].reason?.message || 'Refresh failed';
      saveFile();
      return snapshot();
    }
    try { await pull(which); }
    catch (e) { state[which].error = e.message || 'Refresh failed'; saveFile(); }
    return snapshot();
  })();
  runs[key] = job;
  job.finally(() => { if (runs[key] === job) delete runs[key]; });
  return job;
}

export function snapshot() {
  return {
    x4: state.x4,
    x36: state.x36,
    sheet: 'Trey Story Inspo',
  };
}

export async function ensure() {
  const jobs = [];
  for (const k of ['x4', 'x36']) if (!state[k].items.length) jobs.push(refresh(k));
  if (jobs.length) await Promise.allSettled(jobs);
  return snapshot();
}

export function find(url) {
  const u = String(url || '').trim();
  for (const k of ['x4', 'x36']) {
    const hit = state[k].items.find(i => i.url === u);
    if (hit) return { ...hit, which: k };
  }
  return null;
}

export function start() {
  const tick = () => {
    const now = Date.now();
    for (const k of ['x4', 'x36']) if (now - (state[k].updated || 0) >= TABS[k].every) refresh(k).catch(() => {});
  };
  refresh('all').catch(() => {});
  setInterval(tick, 10 * 60e3);
}

if (process.argv.includes('--check')) {
  const sample = `"Rank","Impressions","Date / Time","Likes","X Account","Headline","Link"\n"1","193,513","6:40 AM - Dec 18, 2026","2,068","@VigilantFox","A woman tells Brian Atlas her future husband must make ""at least 5 mil"" a year","https://x.com/VigilantFox/status/1"\n"2","1,795,550","10:12 AM - Dec 17, 2026","31,188","EricLDaugh","Hello","https://x.com/EricLDaugh/status/2"\n`;
  const items = rowsToItems(sample, 3);
  const fails = [];
  if (items.length !== 2) fails.push('count ' + items.length);
  if (!items[0]?.title.includes('"at least 5 mil"')) fails.push('quotes ' + items[0]?.title);
  if (items[0]?.impressionsCompact !== '193.5K') fails.push('imp ' + items[0]?.impressionsCompact);
  if (items[0]?.likesCompact !== '2.1K') fails.push('likes ' + items[0]?.likesCompact);
  if (items[0]?.dateText !== '6:40 AM - Dec 18, 2026') fails.push('date ' + items[0]?.dateText);
  if (items[1]?.impressionsCompact !== '1.8M') fails.push('m ' + items[1]?.impressionsCompact);
  if (items[1]?.account !== '@EricLDaugh') fails.push('acct ' + items[1]?.account);
  if (items[1]?.likesCompact !== '31.2K') fails.push('lk ' + items[1]?.likesCompact);
  if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
  console.log('xsheet ok');
}
