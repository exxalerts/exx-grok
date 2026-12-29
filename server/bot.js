// Signed webhook + one-time callback tokens for Grok Bot Facebook write-ups.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './env.js';
import { timingEqual } from './auth.js';
import { kvGet, kvSet, kvEnabled } from './marks.js';

const TOKEN_KV_KEY = 'exx:bot-tokens';

export const ARTICLE_TEXT_MAX = 15000;
// Grok Bot truncates webhook bodies at about 4 KB. Keep the signed JSON under that
// so callbackUrl and callbackToken are never cut off the end of the body.
export const WEBHOOK_BODY_MAX = 3500;

const tokens = new Map(); // draftId -> { token, exp }
const waiters = new Map(); // draftId -> { resolve, timer }
let tokenFile = '';
let lastOrigin = '';

const numEnv = (k, d) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export const tokenTtlMs = () => numEnv('BOT_TOKEN_TTL_MS', 15 * 60e3);
export const callbackWaitMs = () => numEnv('BOT_CALLBACK_WAIT_MS', 120000);
export const articleFetchMs = () => numEnv('BOT_ARTICLE_FETCH_MS', 6000);

export function botConfigured() {
  return !!(cfg.botWebhookUrl && cfg.botWebhookSecret);
}

export function signBody(secret, rawBody, t = Math.floor(Date.now() / 1000)) {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const payload = Buffer.concat([Buffer.from(String(t) + '.', 'utf8'), body]);
  const v1 = crypto.createHmac('sha256', String(secret || '')).update(payload).digest('hex');
  return { t, v1, header: `t=${t},v1=${v1}` };
}

export function rememberOrigin(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim()
    || (req?.socket?.encrypted ? 'https' : 'http');
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  if (host) lastOrigin = proto + '://' + host;
}

export function callbackUrl() {
  const env = String(cfg.publicUrl || '').replace(/\/+$/, '');
  const origin = env || lastOrigin || `http://127.0.0.1:${cfg.port}`;
  return origin.replace(/\/+$/, '') + '/api/bot-post';
}

function tokenSnapshot() {
  const obj = {};
  for (const [id, rec] of tokens) {
    if (rec?.token && rec.exp > Date.now()) obj[id] = { token: rec.token, exp: rec.exp };
  }
  return obj;
}

function loadTokenMap(raw) {
  const now = Date.now();
  for (const [id, rec] of Object.entries(raw || {})) {
    if (rec?.token && Number(rec.exp) > now) tokens.set(id, { token: String(rec.token), exp: Number(rec.exp) });
  }
}

function saveTokens() {
  const body = JSON.stringify(tokenSnapshot());
  if (tokenFile) {
    try {
      const tmp = tokenFile + '.tmp';
      fs.writeFileSync(tmp, body);
      fs.renameSync(tmp, tokenFile);
    } catch { /* disk is best effort */ }
  }
  if (kvEnabled()) kvSet(TOKEN_KV_KEY, body).catch(e => console.warn('bot tokens: Key Value save failed:', e.message));
}

export async function initTokens(dataDir) {
  tokenFile = path.join(dataDir, 'bot-tokens.json');
  tokens.clear();
  try { loadTokenMap(JSON.parse(fs.readFileSync(tokenFile, 'utf8'))); } catch { /* first run */ }
  if (!kvEnabled()) return;
  try {
    const remote = await kvGet(TOKEN_KV_KEY);
    if (remote) loadTokenMap(JSON.parse(remote));
  } catch (e) { console.warn('bot tokens: Key Value load failed:', e.message); }
}

export function issueToken(draftId) {
  // One active token per draft. A new send replaces and invalidates the previous token.
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + tokenTtlMs();
  tokens.set(String(draftId), { token, exp });
  saveTokens();
  return { token, exp };
}

export function packWebhookPayload({ draftId, callbackUrl, callbackToken, storyUrl, title, articleText } = {}) {
  const id = String(draftId || '');
  const url = String(callbackUrl || '');
  const token = String(callbackToken || '');
  if (!id || !url || !token) throw new Error('Webhook payload is missing callbackUrl or callbackToken.');
  const head = {
    draftId: id,
    callbackUrl: url,
    callbackToken: token,
    storyUrl: String(storyUrl || ''),
    title: String(title || '').slice(0, 400),
  };
  let text = trimArticleText(articleText);
  let payload = { ...head, articleText: text };
  let raw = JSON.stringify(payload);
  while (Buffer.byteLength(raw) > WEBHOOK_BODY_MAX && text.length > 0) {
    const overflow = Buffer.byteLength(raw) - WEBHOOK_BODY_MAX;
    text = text.slice(0, Math.max(0, text.length - Math.max(overflow, 64)));
    payload = { ...head, articleText: text };
    raw = JSON.stringify(payload);
  }
  if (!payload.callbackUrl || !payload.callbackToken) throw new Error('Webhook payload is missing callbackUrl or callbackToken.');
  return payload;
}

export function dropToken(draftId) {
  tokens.delete(String(draftId));
  saveTokens();
}

export function consumeToken(draftId, given) {
  const id = String(draftId || '');
  const rec = tokens.get(id);
  const incoming = String(given || '');
  if (!rec) {
    timingEqual(incoming || 'x', 'y');
    return { ok: false, reason: 'missing' };
  }
  if (Date.now() > rec.exp) {
    tokens.delete(id);
    saveTokens();
    timingEqual(incoming || 'x', rec.token);
    return { ok: false, reason: 'expired' };
  }
  if (!timingEqual(incoming, rec.token)) return { ok: false, reason: 'mismatch' };
  tokens.delete(id);
  saveTokens();
  return { ok: true };
}

export function waitForCallback(draftId, ms = callbackWaitMs()) {
  const id = String(draftId);
  cancelWait(id);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      waiters.delete(id);
      resolve(false);
    }, ms);
    waiters.set(id, {
      resolve: ok => {
        clearTimeout(timer);
        waiters.delete(id);
        resolve(!!ok);
      },
    });
  });
}

export function notifyCallback(draftId) {
  const w = waiters.get(String(draftId));
  if (w) w.resolve(true);
}

export function cancelWait(draftId) {
  const w = waiters.get(String(draftId));
  if (w) w.resolve(false);
}

export async function postWebhook(payload) {
  if (!botConfigured()) throw new Error('Bot webhook is not configured.');
  const packed = packWebhookPayload(payload);
  const raw = Buffer.from(JSON.stringify(packed), 'utf8');
  if (!packed.callbackUrl || !packed.callbackToken) throw new Error('Webhook payload is missing callbackUrl or callbackToken.');
  const { header } = signBody(cfg.botWebhookSecret, raw);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(cfg.botWebhookUrl, {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Exx-Signature': header,
      },
      body: raw,
    });
    if (!r.ok) throw new Error('Bot webhook HTTP ' + r.status);
    return true;
  } finally {
    clearTimeout(timer);
  }
}

export function trimArticleText(text) {
  return String(text || '').replace(/\u0000/g, '').trim().slice(0, ARTICLE_TEXT_MAX);
}
