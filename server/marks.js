// Shared "Posted" marks, so coworkers can see which stories have already been posted.
// Stored in Render Key Value (Redis-compatible) when REDIS_URL / KEY_VALUE_URL is set, so marks survive
// web-service restarts, sleeps and redeploys; otherwise in memory plus data/posted.json on this server's disk.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';

const KEY = 'exx:posted';
const KEEP_MS = 14 * 864e5; // marks older than 2 weeks are dropped
export const ACCOUNTS = ['APN', 'TP', 'CR', 'CK'];
const ACCOUNT_SET = new Set(ACCOUNTS);
const marks = new Map(); // id -> { at, title, accounts: { APN: ts, ... }, legacy?: true }
let file = '', url = process.env.REDIS_URL || process.env.KEY_VALUE_URL || '';
export const backend = () => (url ? 'keyvalue' : 'file');
export const isAccount = a => ACCOUNT_SET.has(String(a || '').toUpperCase());

function accountList(accounts) {
  return ACCOUNTS.filter(a => accounts && accounts[a]);
}

// Accept current { at, title, accounts }, older { at, title }, a lone account field,
// and a few other shapes that may already be in Redis. Never throw.
export function normalizeMark(raw) {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const at = Number(v.at) || Date.now();
  const title = String(v.title || '').slice(0, 300);
  const accounts = {};
  const take = (name, ts) => {
    const acct = String(name || '').toUpperCase();
    if (!ACCOUNT_SET.has(acct)) return;
    accounts[acct] = Number(ts) || at;
  };
  if (v.accounts && typeof v.accounts === 'object' && !Array.isArray(v.accounts)) {
    for (const [k, ts] of Object.entries(v.accounts)) take(k, ts === true ? at : ts);
  } else if (Array.isArray(v.accounts)) {
    for (const k of v.accounts) take(k, at);
  } else if (typeof v.accounts === 'string') {
    for (const k of v.accounts.split(/[,\s]+/)) take(k, at);
  }
  if (v.account) take(v.account, at);
  if (Array.isArray(v.postedAccounts)) for (const k of v.postedAccounts) take(k, at);
  const list = accountList(accounts);
  const legacy = !list.length;
  return { at, title, accounts, legacy, postedAccounts: list };
}

function packMark(v) {
  const n = normalizeMark(v);
  if (!n) return null;
  const out = { at: n.at, title: n.title };
  if (!n.legacy) out.accounts = n.accounts;
  return out;
}

function loadEntry(id, raw) {
  const n = normalizeMark(raw);
  if (n) marks.set(String(id), n);
}

// ---- tiny RESP client (one connection, commands queued in order) ----
let sock = null, buf = Buffer.alloc(0), waiting = [];
let connecting = null, chain = Promise.resolve();
function encode(args) {
  const parts = [Buffer.from('*' + args.length + '\r\n')];
  for (const a of args) {
    const b = Buffer.isBuffer(a) ? a : Buffer.from(String(a));
    parts.push(Buffer.from('$' + b.length + '\r\n'), b, Buffer.from('\r\n'));
  }
  return Buffer.concat(parts);
}
function parse(b, i = 0) { // returns [value, nextIndex] or null if incomplete
  const nl = b.indexOf('\r\n', i); if (nl < 0) return null;
  const t = String.fromCharCode(b[i]), line = b.toString('utf8', i + 1, nl);
  if (t === '+') return [line, nl + 2];
  if (t === '-') return [new Error(line), nl + 2];
  if (t === ':') return [Number(line), nl + 2];
  if (t === '$') { const n = Number(line); if (n < 0) return [null, nl + 2]; if (b.length < nl + 2 + n + 2) return null; return [b.toString('utf8', nl + 2, nl + 2 + n), nl + 2 + n + 2]; }
  if (t === '*') { const n = Number(line); if (n < 0) return [null, nl + 2]; const out = []; let j = nl + 2; for (let k = 0; k < n; k++) { const r = parse(b, j); if (!r) return null; out.push(r[0]); j = r[1]; } return [out, j]; }
  return [new Error('bad reply'), b.length];
}
function connect() {
  if (sock) return Promise.resolve();
  if (connecting) return connecting;
  connecting = new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = { host: u.hostname, port: Number(u.port) || 6379 };
    const s = u.protocol === 'rediss:' ? tls.connect({ ...opts, servername: u.hostname }) : net.connect(opts);
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      connecting = null;
      if (err) reject(err); else resolve();
    };
    s.setTimeout(15000, () => s.destroy(new Error('Key Value timeout')));
    s.once(u.protocol === 'rediss:' ? 'secureConnect' : 'connect', async () => {
      s.setTimeout(0); sock = s;
      try {
        if (u.password) await send(u.username ? ['AUTH', decodeURIComponent(u.username), decodeURIComponent(u.password)] : ['AUTH', decodeURIComponent(u.password)]);
        done();
      } catch (e) { done(e); }
    });
    s.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const r = parse(buf); if (!r) break;
        buf = buf.subarray(r[1]);
        const w = waiting.shift();
        if (!w) continue;
        clearTimeout(w.timer);
        if (r[0] instanceof Error) w.reject(r[0]); else w.resolve(r[0]);
      }
    });
    const fail = e => {
      if (sock === s) sock = null;
      buf = Buffer.alloc(0);
      const w = waiting; waiting = [];
      w.forEach(x => { clearTimeout(x.timer); x.reject(e || new Error('Key Value closed')); });
      done(e || new Error('Key Value closed'));
    };
    s.on('error', fail); s.on('close', () => fail(new Error('Key Value closed')));
  });
  return connecting;
}
function send(args) {
  return new Promise((resolve, reject) => {
    if (!sock) { reject(new Error('Key Value closed')); return; }
    const w = { resolve, reject, timer: setTimeout(() => {
      const i = waiting.indexOf(w);
      if (i >= 0) waiting.splice(i, 1);
      reject(new Error('Key Value timeout'));
      try { sock?.destroy(); } catch { /* ignore */ }
    }, 30000) };
    waiting.push(w);
    sock.write(encode(args));
  });
}
async function cmd(args) {
  const run = chain.then(async () => {
    if (!url) throw new Error('Key Value URL is not set');
    if (!sock) await connect();
    return send(args);
  });
  chain = run.catch(() => {});
  return run;
}

// ---- store ----
function saveFile() {
  try {
    const out = {};
    for (const [k, v] of marks) { const packed = packMark(v); if (packed) out[k] = packed; }
    fs.writeFileSync(file, JSON.stringify(out));
  } catch { /* best effort */ }
}
async function persist(id, value) {
  if (!url) return;
  if (value) await cmd(['HSET', KEY, id, JSON.stringify(packMark(value))]);
  else await cmd(['HDEL', KEY, id]);
}
export async function init(dataDir) {
  file = path.join(dataDir, 'posted.json');
  try {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) loadEntry(k, v);
  } catch { /* none yet */ }
  if (!url) return;
  try {
    const all = await cmd(['HGETALL', KEY]);
    for (let i = 0; i + 1 < (all || []).length; i += 2) loadEntry(all[i], all[i + 1]);
    console.log(`posted marks: ${marks.size} loaded from Key Value`);
  } catch (e) { console.warn('posted marks: Key Value unavailable, using local file:', e.message); }
}
export async function list() {
  if (url) { // pick up marks other instances or restarts wrote
    try {
      const all = await cmd(['HGETALL', KEY]);
      marks.clear();
      for (let i = 0; i + 1 < (all || []).length; i += 2) loadEntry(all[i], all[i + 1]);
    } catch { /* serve memory */ }
  }
  const now = Date.now();
  for (const [k, v] of marks) {
    const n = normalizeMark(v);
    if (!n || now - (n.at || 0) > KEEP_MS) { marks.delete(k); if (url) cmd(['HDEL', KEY, k]).catch(() => {}); }
    else marks.set(k, n);
  }
  return Object.fromEntries(marks);
}
export async function set(id, posted, title = '', account = '') {
  id = String(id).slice(0, 300); title = String(title || '').slice(0, 300);
  const acct = account ? String(account).toUpperCase() : '';
  if (acct && !ACCOUNT_SET.has(acct)) throw Object.assign(new Error('account must be APN, TP, CR, or CK'), { code: 400 });
  const prev = normalizeMark(marks.get(id)) || { at: Date.now(), title, accounts: {}, legacy: true, postedAccounts: [] };
  if (title) prev.title = title;
  if (acct) {
    const accounts = { ...(prev.accounts || {}) };
    if (posted) accounts[acct] = Date.now();
    else delete accounts[acct];
    const list = accountList(accounts);
    if (!list.length) {
      marks.delete(id);
      await persist(id, null);
      saveFile();
      return null;
    }
    const v = { at: Date.now(), title: prev.title || title, accounts, legacy: false, postedAccounts: list };
    marks.set(id, v);
    await persist(id, v);
    saveFile();
    return v;
  }
  if (posted) {
    const v = prev.legacy || !accountList(prev.accounts).length
      ? { at: Date.now(), title: prev.title || title, accounts: {}, legacy: true, postedAccounts: [] }
      : { ...prev, at: Date.now(), title: prev.title || title };
    marks.set(id, v);
    await persist(id, v);
    saveFile();
    return v;
  }
  marks.delete(id);
  await persist(id, null);
  saveFile();
  return null;
}

export const kvEnabled = () => !!url;
export async function kvGet(key) {
  if (!url) return null;
  const v = await cmd(['GET', key]);
  return v == null ? null : String(v);
}
export async function kvSet(key, value) {
  if (!url) return false;
  await cmd(['SET', key, String(value)]);
  return true;
}
