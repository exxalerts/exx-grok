// Restart checks: Post Drafts, photos, graphics, and bot tokens must survive a process restart.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function encode(args) {
  return '*' + args.length + '\r\n' + args.map(a => {
    const s = String(a);
    return '$' + Buffer.byteLength(s) + '\r\n' + s + '\r\n';
  }).join('');
}
function parse(b, i = 0) {
  const nl = b.indexOf('\r\n', i); if (nl < 0) return null;
  const t = String.fromCharCode(b[i]), line = b.toString('utf8', i + 1, nl);
  if (t === '$') {
    const n = Number(line); if (n < 0) return [null, nl + 2];
    if (b.length < nl + 2 + n + 2) return null;
    return [b.toString('utf8', nl + 2, nl + 2 + n), nl + 2 + n + 2];
  }
  if (t === '*') {
    const n = Number(line); if (n < 0) return [null, nl + 2];
    const out = []; let j = nl + 2;
    for (let k = 0; k < n; k++) { const r = parse(b, j); if (!r) return null; out.push(r[0]); j = r[1]; }
    return [out, j];
  }
  return [new Error('bad request'), b.length];
}

async function startRedis() {
  const kv = { str: new Map(), hash: new Map() };
  const server = net.createServer(sock => {
    let buf = Buffer.alloc(0);
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const r = parse(buf); if (!r) break;
        buf = buf.subarray(r[1]);
        const args = (r[0] || []).map(x => String(x ?? ''));
        const cmd = (args[0] || '').toUpperCase();
        let reply = '+OK\r\n';
        if (cmd === 'GET') {
          const v = kv.str.get(args[1]);
          reply = v == null ? '$-1\r\n' : '$' + Buffer.byteLength(v) + '\r\n' + v + '\r\n';
        } else if (cmd === 'SET') {
          kv.str.set(args[1], args[2] ?? '');
        } else if (cmd === 'HSET') {
          if (!kv.hash.has(args[1])) kv.hash.set(args[1], new Map());
          kv.hash.get(args[1]).set(args[2], args[3] ?? '');
          reply = ':1\r\n';
        } else if (cmd === 'HDEL') {
          kv.hash.get(args[1])?.delete(args[2]);
          reply = ':1\r\n';
        } else if (cmd === 'HGETALL') {
          const h = kv.hash.get(args[1]) || new Map();
          const items = [...h.entries()].flat();
          reply = '*' + items.length + '\r\n' + items.map(v => '$' + Buffer.byteLength(v) + '\r\n' + v + '\r\n').join('');
        } else if (cmd === 'AUTH' || cmd === 'PING') {
          reply = cmd === 'PING' ? '+PONG\r\n' : '+OK\r\n';
        } else {
          reply = '-ERR unknown command\r\n';
        }
        sock.write(reply);
      }
    });
  });
  const port = 20000 + Math.floor(Math.random() * 1000);
  await new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', resolve);
    server.on('error', reject);
  });
  return { kv, port, close: () => new Promise(r => server.close(() => r())) };
}

async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(80);
  }
  throw new Error('timeout: ' + label);
}

async function withApp(env, fn) {
  const port = 18100 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      APP_PASSWORD: 'test-pass',
      SESSION_SECRET: 'test-session-secret',
      AI_API_KEY: '',
      XAI_API_KEY: '',
      OPENAI_API_KEY: '',
      ALLOW_PUBLISH: '0',
      EXX_BOT_WEBHOOK_URL: '',
      EXX_BOT_WEBHOOK_SECRET: '',
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => {
      try {
        const r = await fetch(base + '/login');
        return (r.status === 200 || r.status === 302) && /facebook drafts:/.test(log);
      } catch { return false; }
    }, 12000, 'server start\n' + log);
    const login = await fetch(base + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=test-pass',
      redirect: 'manual',
    });
    const cookie = (login.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ')
      || String(login.headers.get('set-cookie') || '').split(';')[0];
    await fn({ base, cookie, log });
  } finally {
    child.kill('SIGTERM');
    await sleep(200);
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

async function api(base, cookie, pathName, body) {
  const r = await fetch(base + pathName, {
    method: body ? 'POST' : 'GET',
    headers: { Cookie: cookie, 'X-EXX-App': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, data: d };
}

async function seedDraft(base, cookie, title, url) {
  const started = await api(base, cookie, '/api/fb/from-news', {
    item: { title, url, summary: title, src: 'Test' },
  });
  check(started.status === 200 && started.data.draft?.id, 'draft created: ' + title);
  const id = started.data.draft.id;
  const saved = await api(base, cookie, '/api/fb/drafts/save', {
    id,
    headline: title,
    body: 'Saved write-up for ' + title + '.\n\nSecond paragraph stays.',
    graphic: {
      layout: 'single',
      custom: true,
      thumb: PIXEL,
      preview: PIXEL,
      photos: [{ url: PIXEL, zoom: 100, panX: 0, panY: 0 }],
      maker: 'collinhq',
      makerMode: 'dt',
      makerState: { type: 'exx-maker-sync:v1', text: title, aspect: '4:5', photos: [{ kind: 'image', src: PIXEL }], inset: { enabled: false, items: [] } },
    },
  });
  check(saved.status === 200 && saved.data.draft?.headline === title, 'draft edits saved: ' + title);
  const photo = await api(base, cookie, '/api/fb/drafts/image', { id, dataUrl: PIXEL });
  check(photo.status === 200 && (photo.data.draft?.images || []).some(i => String(i.url || '').startsWith('data:image/')), 'uploaded photo saved: ' + title);
  await waitFor(async () => {
    const listed = await api(base, cookie, '/api/fb');
    const d = findDraft(listed, id);
    return d && d.status !== 'generating' ? d : false;
  }, 12000, 'draft finished generating: ' + title);
  const again = await api(base, cookie, '/api/fb/drafts/save', {
    id,
    headline: title,
    body: 'Saved write-up for ' + title + '.\n\nSecond paragraph stays.',
  });
  check(again.status === 200 && again.data.draft?.headline === title, 'draft edits kept after generation: ' + title);
  return id;
}

function findDraft(list, id) {
  return (list.data.drafts || []).find(d => d.id === id);
}

// Disk restart: DATA_DIR survives, Redis is off.
{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-drafts-disk-'));
  let draftId = '';
  await withApp({ DATA_DIR: dataDir, REDIS_URL: '' }, async ({ base, cookie }) => {
    draftId = await seedDraft(base, cookie, 'Disk restart keeps this Somalia draft', 'https://example.com/somalia-disk');
    const listed = await api(base, cookie, '/api/fb');
    check(!!findDraft(listed, draftId), 'draft visible before disk restart');
  });
  check(fs.existsSync(path.join(dataDir, 'fb.json')), 'fb.json written to DATA_DIR');
  await withApp({ DATA_DIR: dataDir, REDIS_URL: '' }, async ({ base, cookie }) => {
    const listed = await api(base, cookie, '/api/fb');
    const d = findDraft(listed, draftId);
    check(!!d, 'draft survives simulated disk restart');
    check(d?.headline === 'Disk restart keeps this Somalia draft', 'headline survives disk restart');
    check((d?.body || '').includes('Second paragraph stays.'), 'body survives disk restart');
    check((d?.images || []).some(i => String(i.url || '').startsWith('data:image/')), 'uploaded photo survives disk restart');
    check(d?.graphic?.maker === 'collinhq' && d?.graphic?.preview, 'graphic survives disk restart');
  });
}

// Ephemeral disk restart: wipe DATA_DIR, restore from Key Value.
{
  const redis = await startRedis();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-drafts-kv-'));
  let draftId = '';
  try {
    await withApp({ DATA_DIR: dataDir, REDIS_URL: `redis://127.0.0.1:${redis.port}` }, async ({ base, cookie }) => {
      draftId = await seedDraft(base, cookie, 'Key Value restart keeps this drones draft', 'https://example.com/drones-kv');
    });
    check(!!redis.kv.str.get('exx:fb'), 'draft snapshot stored in Key Value');
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
    await withApp({ DATA_DIR: dataDir, REDIS_URL: `redis://127.0.0.1:${redis.port}` }, async ({ base, cookie }) => {
      const listed = await api(base, cookie, '/api/fb');
      const d = findDraft(listed, draftId);
      check(!!d, 'draft survives wiped DATA_DIR when Key Value still has it');
      check(d?.headline === 'Key Value restart keeps this drones draft', 'headline restored from Key Value');
      check((d?.images || []).some(i => String(i.url || '').startsWith('data:image/')), 'photo restored from Key Value');
      check(d?.graphic?.makerState?.text === 'Key Value restart keeps this drones draft', 'graphic maker state restored from Key Value');
    });
  } finally {
    await redis.close();
  }
}

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('drafts.check ok');
