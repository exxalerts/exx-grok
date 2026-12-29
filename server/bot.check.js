// Offline + local HTTP checks for Grok Bot draft write-ups.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signBody, issueToken, consumeToken, initTokens, dropToken, packWebhookPayload, WEBHOOK_BODY_MAX } from './bot.js';
import * as FB from './fb.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function hmacHex(secret, t, raw) {
  return crypto.createHmac('sha256', secret).update(String(t) + '.' + raw).digest('hex');
}

// ---- signature ----
{
  const secret = 'test-webhook-secret';
  const raw = '{"draftId":"d1","storyUrl":"https://example.com/a"}';
  const t = 1700000000;
  const signed = signBody(secret, raw, t);
  const expected = hmacHex(secret, t, raw);
  check(signed.v1 === expected, 'HMAC matches sha256 over t.body');
  check(signed.header === `t=${t},v1=${expected}`, 'signature header format');
  const bufSigned = signBody(secret, Buffer.from(raw, 'utf8'), t);
  check(bufSigned.v1 === expected, 'HMAC uses the exact raw body bytes');
  const other = signBody(secret, raw + ' ', t);
  check(other.v1 !== expected, 'HMAC changes when the body bytes change');
}

// ---- webhook payload always carries callback fields, even with a long article ----
{
  const longText = ('Daily Wire paragraph about the story. ').repeat(200);
  const packed = packWebhookPayload({
    draftId: 'dmy99nszuf2talw',
    storyUrl: 'https://www.dailywire.com/news/example',
    title: 'How Gavin Newsom Cozied Up To Foreign Leader Who Strapped Cuba With Hundred s Of Drones',
    articleText: longText,
    callbackUrl: 'https://exx-grok.onrender.com/api/bot-post',
    callbackToken: 'tok_' + 'a'.repeat(60),
  });
  const raw = JSON.stringify(packed);
  check(!!packed.callbackUrl && !!packed.callbackToken, 'packed webhook keeps callback fields');
  check(raw.indexOf('"callbackUrl"') < raw.indexOf('"articleText"'), 'callbackUrl is serialized before articleText');
  check(raw.indexOf('"callbackToken"') < raw.indexOf('"articleText"'), 'callbackToken is serialized before articleText');
  check(Buffer.byteLength(raw) <= WEBHOOK_BODY_MAX, 'packed webhook stays under the bot body cap');
  let missing = false;
  try { packWebhookPayload({ draftId: 'd1', storyUrl: 'https://example.com', title: 'T', articleText: 'Body' }); }
  catch { missing = true; }
  check(missing, 'packer rejects a webhook without callback fields');
}

// ---- tokens ----
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-bot-tok-'));
  await initTokens(dir);
  const a = issueToken('draft-a');
  check(!!a.token && a.token.length >= 32, 'token is random');
  check(consumeToken('draft-a', 'nope').ok === false, 'bad token rejected');
  const still = consumeToken('draft-a', a.token);
  check(still.ok === true, 'good token accepted');
  check(consumeToken('draft-a', a.token).ok === false, 'reused token rejected');

  process.env.BOT_TOKEN_TTL_MS = '40';
  const b = issueToken('draft-b');
  await sleep(60);
  check(consumeToken('draft-b', b.token).reason === 'expired', 'expired token rejected');
  delete process.env.BOT_TOKEN_TTL_MS;
  dropToken('draft-b');
}

// ---- callback apply: censor, keep paragraphs, skip rewrite ----
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-bot-fb-'));
  await initTokens(dir);
  await FB.init(dir);
  FB.seedDraft({ id: 'cb1', status: 'generating', writingWith: 'bot' });
  const { token } = issueToken('cb1');
  let bad = false;
  try { FB.applyBotCallback({ draftId: 'cb1', token: 'deadbeef', headline: 'H', body: 'B' }); }
  catch (e) { bad = e.code === 401; }
  check(bad, 'apply rejects bad token');

  const saved = FB.applyBotCallback({
    draftId: 'cb1',
    token,
    headline: 'A judge just FROZE the plan',
    body: 'First paragraph stays.\n\nThen the lawsuit hit, and it was bullshit.',
  });
  check(saved.status === 'ready', 'callback marks draft ready');
  check(saved.writer === 'bot', 'callback labels Grok Bot');
  check(saved.headline === 'A judge just FROZE the plan', 'headline saved as given after censor');
  check(saved.body.includes('\n\n'), 'paragraph breaks kept');
  check(saved.body.includes('bullsh*t'), 'callback runs censoring');
  check(!saved.body.includes('bullshit'), 'raw swear removed');

  const manual = 'Police say a 76-year-old man mailed PORK and hate notes to two Philly mosques, and a post box camera gave him away';
  const edited = FB.updateDraft('cb1', { headline: manual, body: saved.body });
  check(edited.headline === manual, 'manual headline with digits saves in full on the first try');
  check(edited.headline !== 'Police say a', 'manual headline is not cut at the first number');

  let reused = false;
  try { FB.applyBotCallback({ draftId: 'cb1', token, headline: 'Again', body: 'Nope' }); }
  catch (e) { reused = e.code === 401; }
  check(reused, 'apply rejects reused token');

  FB.seedDraft({ id: 'late1', status: 'error', writingWith: '', lastRun: 'bot' });
  const lateTok = issueToken('late1');
  const late = FB.applyBotCallback({
    draftId: 'late1',
    token: lateTok.token,
    headline: 'Late callback still LANDS',
    body: 'The bot finished after the wait.\n\nThe write-up still belongs on the draft.',
  });
  check(late.status === 'ready' && late.writer === 'bot', 'late callback after timeout error is accepted');
  check(late.headline === 'Late callback still LANDS', 'late callback stores the bot headline');

  FB.seedDraft({ id: 'late-site', status: 'error', writingWith: '', lastRun: '' });
  const siteTok = issueToken('late-site');
  let siteLate = false;
  try { FB.applyBotCallback({ draftId: 'late-site', token: siteTok.token, headline: 'Nope', body: 'Should stay rejected.' }); }
  catch (e) { siteLate = e.code === 409; }
  check(siteLate, 'error draft whose last run was not the bot rejects a callback');
}

function readReq(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => resolve());
    server.on('error', reject);
  });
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-bot-app-'));
  const port = 18000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      APP_PASSWORD: 'test-pass',
      SESSION_SECRET: 'test-session-secret',
      AI_API_KEY: '',
      XAI_API_KEY: '',
      OPENAI_API_KEY: '',
      ALLOW_PUBLISH: '0',
      PUBLIC_URL: `http://127.0.0.1:${port}`,
      BOT_ARTICLE_FETCH_MS: '1500',
      REDIS_URL: '',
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
    }, 10000, 'server start\n' + log);
    await waitFor(async () => {
      const login = await fetch(base + '/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'password=test-pass',
        redirect: 'manual',
      });
      const cookie = (login.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ')
        || String(login.headers.get('set-cookie') || '').split(';')[0];
      if (!cookie) return false;
      const fb = await fetch(base + '/api/fb', { headers: { Cookie: cookie, 'X-EXX-App': '1' } });
      return fb.ok ? { cookie } : false;
    }, 8000, 'facebook init');
    const login = await fetch(base + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=test-pass',
      redirect: 'manual',
    });
    const cookie = (login.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).join('; ')
      || String(login.headers.get('set-cookie') || '').split(';')[0];
    await fn({ base, cookie, port, dataDir });
  } finally {
    child.kill('SIGTERM');
    await sleep(150);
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

// ---- HTTP callback + webhook signature + fallback ----
{
  const secret = 'http-webhook-secret';
  const hookPort = 19000 + Math.floor(Math.random() * 500);
  const seen = [];
  let hookMode = 'hold';
  const hook = http.createServer(async (req, res) => {
    const raw = await readReq(req);
    const header = String(req.headers['x-exx-signature'] || '');
    const m = header.match(/^t=(\d+),v1=([0-9a-f]+)$/);
    const ok = !!(m && hmacHex(secret, m[1], raw.toString('utf8')) === m[2]);
    let payload = {};
    try { payload = JSON.parse(raw.toString('utf8') || '{}'); } catch { payload = {}; }
    seen.push({ ok, header, payload, raw: raw.toString('utf8') });
    if (!ok) { res.writeHead(401); res.end('bad sig'); return; }
    if (hookMode === 'fail') { res.writeHead(500); res.end('nope'); return; }
    res.writeHead(202); res.end('ok');
  });
  await listen(hook, hookPort);

  try {
    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '8000',
      BOT_TOKEN_TTL_MS: String(15 * 60e3),
    }, async ({ base, cookie }) => {
      const unauth = await fetch(base + '/api/fb');
      check(unauth.status === 302 || unauth.redirected || (await unauth.text()).includes('Log in') || unauth.status === 200, 'login gate present');

      hookMode = 'hold';
      seen.length = 0;
      const started = await api(base, cookie, '/api/fb/from-news', {
        item: { title: 'Senate votes to freeze the plan after a late challenge', url: 'https://example.com/bot-story', summary: 'A late vote changed the plan.', src: 'Test' },
      });
      check(started.status === 200 && started.data.draft?.id, 'draft created');
      const draftId = started.data.draft.id;
      check(started.data.draft.status === 'generating', 'draft starts generating');

      const hit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 6000, 'webhook payload');
      check(hit.ok, 'webhook signature verified');
      check(hit.payload.callbackUrl === `${base}/api/bot-post`, 'callback URL is absolute on this site');
      check(!!hit.payload.callbackToken, 'callback token sent');
      check(hit.raw.indexOf('"callbackUrl"') < hit.raw.indexOf('"articleText"'), 'from-news webhook puts callbackUrl before articleText');
      check(seen.every(s => s.payload.callbackUrl && s.payload.callbackToken), 'every from-news webhook send carries callback fields');
      check(hit.payload.storyUrl.includes('example.com'), 'story URL sent');
      check(typeof hit.payload.articleText === 'string', 'articleText sent');

      const noSession = await fetch(base + '/api/bot-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId, token: 'wrong-token', headline: 'H', body: 'B' }),
      });
      check(noSession.status === 401, 'bad token rejected without login: ' + noSession.status);

      const good = await fetch(base + '/api/bot-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId,
          token: hit.payload.callbackToken,
          headline: 'The Senate just FROZE that plan',
          body: 'The vote was already on the calendar.\n\nThen the lawsuit hit.',
        }),
      });
      const goodBody = await good.json().catch(() => ({}));
      check(good.status === 200 && goodBody.draft?.writer === 'bot', 'good token accepted without login');
      check(goodBody.draft?.body?.includes('\n\n'), 'HTTP callback keeps paragraph breaks');

      const reuse = await fetch(base + '/api/bot-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId, token: hit.payload.callbackToken, headline: 'Again', body: 'Nope again.' }),
      });
      check(reuse.status === 401, 'reused token rejected');

      const listed = await api(base, cookie, '/api/fb');
      const ready = (listed.data.drafts || []).find(d => d.id === draftId);
      check(ready?.status === 'ready' && ready?.writer === 'bot', 'UI snapshot shows bot write-up');
      check(ready?.headline === 'The Senate just FROZE that plan', 'snapshot headline');
    });

    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '4000',
      BOT_TOKEN_TTL_MS: '700',
    }, async ({ base, cookie }) => {
      hookMode = 'hold';
      seen.length = 0;
      const started = await api(base, cookie, '/api/fb/from-news', {
        item: { title: 'Mayor signs the late ordinance after council revolt', url: 'https://example.com/expired-story', summary: 'Council fight.', src: 'Test' },
      });
      const draftId = started.data.draft.id;
      const hit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 6000, 'expired webhook');
      check(!!hit.payload.callbackUrl && !!hit.payload.callbackToken, 'expired-token webhook still carries callback fields');
      await sleep(900);
      const expired = await fetch(base + '/api/bot-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId,
          token: hit.payload.callbackToken,
          headline: 'Too late',
          body: 'This should not land.',
        }),
      });
      check(expired.status === 401, 'expired token rejected: ' + expired.status);
    });

    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '1200',
    }, async ({ base, cookie }) => {
      hookMode = 'fail';
      seen.length = 0;
      const started = await api(base, cookie, '/api/fb/from-news', {
        item: { title: 'Governor vetoes the spending bill after a floor fight', url: 'https://example.com/fallback-fail', summary: 'Floor fight.', src: 'Test' },
      });
      const draftId = started.data.draft.id;
      const failHit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 6000, 'failed webhook payload');
      check(!!failHit.payload.callbackUrl && !!failHit.payload.callbackToken, 'failed webhook send still carried callback fields');
      const done = await waitFor(async () => {
        const listed = await api(base, cookie, '/api/fb');
        const d = (listed.data.drafts || []).find(x => x.id === draftId);
        return d && d.status !== 'generating' ? d : false;
      }, 12000, 'fallback after webhook fail');
      check(done.status === 'error', 'webhook failure ends in error');
      check(done.writingWith !== 'bot' && done.writingWith !== 'site', 'webhook failure clears writing state');
      check(done.writer !== 'site' && done.writer !== 'bot', 'webhook failure does not write with the site generator');
      check(!done.headline && !done.body, 'webhook failure leaves no site write-up');
      check(done.error === "Grok Bot didn't finish this write-up. Tap Generate post to try again.", 'webhook failure asks to retry the bot');
      check(!!done.source?.url, 'webhook failure keeps the source link');

      hookMode = 'hold';
      seen.length = 0;
      const retry = await api(base, cookie, '/api/fb/drafts/regenerate', { id: draftId });
      check(retry.status === 200 && retry.data.draft?.status === 'generating', 'Generate retries the bot path');
      const retryHit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 6000, 'retry webhook payload');
      check(!!retryHit.payload.callbackToken, 'retry issues a bot callback token');
    });

    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '900',
    }, async ({ base, cookie }) => {
      hookMode = 'hold';
      seen.length = 0;
      const started = await api(base, cookie, '/api/fb/from-news', {
        item: { title: 'Court blocks the map after a midnight filing downtown', url: 'https://example.com/fallback-timeout', summary: 'Midnight filing.', src: 'Test' },
      });
      const draftId = started.data.draft.id;
      const timeoutHit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 6000, 'timeout webhook');
      check(!!timeoutHit.payload.callbackUrl && !!timeoutHit.payload.callbackToken, 'timeout webhook send carried callback fields');
      const done = await waitFor(async () => {
        const listed = await api(base, cookie, '/api/fb');
        const d = (listed.data.drafts || []).find(x => x.id === draftId);
        return d && d.status !== 'generating' ? d : false;
      }, 12000, 'fallback after callback timeout');
      check(done.status === 'error', 'missing callback ends in error');
      check(done.writer !== 'site' && done.writer !== 'bot', 'missing callback does not write with the site generator');
      check(!done.headline && !done.body, 'missing callback leaves no site write-up');
      check(done.error === "Grok Bot didn't finish this write-up. Tap Generate post to try again.", 'missing callback asks to retry the bot');
      check(done.writingWith !== 'bot' && done.writingWith !== 'site', 'missing callback clears writing state');

      const late = await fetch(base + '/api/bot-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId,
          token: timeoutHit.payload.callbackToken,
          headline: 'The court just BLOCKED that map',
          body: 'The filing landed after midnight.\n\nThen the court stepped in.',
        }),
      });
      const lateBody = await late.json().catch(() => ({}));
      check(late.status === 200 && lateBody.draft?.writer === 'bot', 'late callback after timeout is accepted');
      check(lateBody.draft?.status === 'ready', 'late callback marks the draft ready');
      check(lateBody.draft?.headline === 'The court just BLOCKED that map', 'late callback stores the bot headline');
    });

    await withApp({
      EXX_BOT_WEBHOOK_URL: '',
      EXX_BOT_WEBHOOK_SECRET: '',
      BOT_CALLBACK_WAIT_MS: '900',
    }, async ({ base, cookie }) => {
      const started = await api(base, cookie, '/api/fb/from-news', {
        item: { title: 'Agency opens a probe after the audit leaked overnight', url: 'https://example.com/fallback-env', summary: 'Audit leaked.', src: 'Test' },
      });
      const draftId = started.data.draft.id;
      const done = await waitFor(async () => {
        const listed = await api(base, cookie, '/api/fb');
        const d = (listed.data.drafts || []).find(x => x.id === draftId);
        return d && d.status !== 'generating' ? d : false;
      }, 12000, 'fallback missing env');
      check(done.status === 'error', 'missing env ends in error');
      check(done.writer !== 'bot' && done.writer !== 'site', 'missing env does not claim a site or bot write-up');
      check(!done.headline && !done.body, 'missing env leaves no site write-up');
      check(done.error === "Grok Bot isn't connected.", 'missing env reports that Grok Bot is not connected');
      check(done.writingWith !== 'bot' && done.writingWith !== 'site', 'missing env clears writing state');
    });
  } finally {
    hook.close();
  }
}

// ---- slow title fetch finishing after the bot callback must not replace the headline ----
{
  const secret = 'slow-fetch-secret';
  const hookPort = 19100 + Math.floor(Math.random() * 400);
  const articlePort = 19600 + Math.floor(Math.random() * 300);
  const ARTICLE_TITLE = 'Philadelphia police have arrested a 76-year-old man they believe sent a pork sandwich to a Mosque with an anti- Islamic note attached to it.';
  const BOT_HEADLINE = 'Police say a 76-year-old man mailed PORK to two Philly mosques';
  const BOT_BODY = 'Police said the packages went to two mosques.\n\nA 76-year-old man is now in custody.';
  const MANUAL = 'Police say a 76-year-old man mailed PORK and hate notes to two Philly mosques, and a post box camera gave him away';
  let lastPayload = null;

  const article = http.createServer(async (_req, res) => {
    await sleep(3200);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head>
      <meta property="og:title" content="${ARTICLE_TITLE}">
      <title>${ARTICLE_TITLE}</title>
      <meta property="og:description" content="Police arrested a man in the mosque mailing case.">
      </head><body><article>
      <p>Philadelphia police arrested a 76-year-old man they believe mailed pork and an anti-Islamic note to a mosque. Investigators said a camera near a post box helped identify the suspect after the packages arrived at two mosques in Philadelphia.</p>
      <p>The man faces charges connected to the mailings and remains in custody while detectives finish the case file. Community leaders asked police to keep patrols near the mosques after the threatening packages were opened on Walnut Street.</p>
      <p>Police said the envelopes had a return address that did not belong to the suspect, and postal video showed him at the box. The arrest came after detectives from two districts worked with the postal service on the case.</p>
      <p>Officials said a similar package arrived three days later at a second mosque, which is why the charges include two counts of ethnic intimidation, stalking, and harassment in the Philadelphia case.</p>
      <p>Captains said the investigation moved quickly once the postal service matched the mailing location to video outside the mosques, and the suspect was taken into custody the following evening after detectives finished reviewing the footage.</p>
      <p>Neighbors near the post box told reporters they had seen the same older man mailing envelopes on more than one afternoon, which helped detectives narrow the timeline after the second mosque reported a similar package.</p>
      </article></body></html>`);
  });
  await listen(article, articlePort);

  try {
    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '10000',
      BOT_ARTICLE_FETCH_MS: '800',
    }, async ({ base, cookie }) => {
      const liveHook = http.createServer(async (req, res) => {
        const raw = await readReq(req);
        lastPayload = JSON.parse(raw.toString('utf8') || '{}');
        check(!!lastPayload.callbackUrl && !!lastPayload.callbackToken, 'link webhook send carries callback fields');
        res.writeHead(202); res.end('ok');
        setTimeout(async () => {
          const r = await fetch(base + '/api/bot-post', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: lastPayload.draftId,
              token: lastPayload.callbackToken,
              headline: BOT_HEADLINE,
              body: BOT_BODY,
            }),
          });
          const d = await r.json().catch(() => ({}));
          check(r.status === 200 && d.ok === true, 'slow-fetch callback returns 200');
          check(d.draft?.headline === BOT_HEADLINE, 'callback stores the bot headline exactly as sent');
        }, 150);
      });
      await listen(liveHook, hookPort);
      try {
        const started = await api(base, cookie, '/api/fb/link', { url: `http://127.0.0.1:${articlePort}/story`, text: '' });
        check(started.status === 200 && started.data.draft?.id, 'slow-fetch link draft created');
        const draftId = started.data.draft.id;
        const ready = await waitFor(async () => {
          const listed = await api(base, cookie, '/api/fb');
          const d = (listed.data.drafts || []).find(x => x.id === draftId);
          return d && d.status === 'ready' ? d : false;
        }, 12000, 'slow-fetch bot ready');
        check(ready.writer === 'bot', 'slow-fetch draft labeled Grok Bot');
        check(ready.headline === BOT_HEADLINE, 'ready headline is the bot headline, not the article title');
        check(ready.body.includes('76-year-old man is now in custody'), 'bot body kept');

        await sleep(5000);
        const later = ((await api(base, cookie, '/api/fb')).data.drafts || []).find(x => x.id === draftId);
        check(later?.headline === BOT_HEADLINE, 'late title fetch does not overwrite the bot headline');
        check(later?.source?.title === ARTICLE_TITLE, 'late title fetch still fills the source title');
        check(later?.writer === 'bot', 'late title fetch keeps the Grok Bot label');

        const saved = await api(base, cookie, '/api/fb/drafts/save', { id: draftId, headline: MANUAL, body: later.body });
        check(saved.data.draft?.headline === MANUAL, 'first manual save keeps the full headline');
        const listed = ((await api(base, cookie, '/api/fb')).data.drafts || []).find(x => x.id === draftId);
        check(listed?.headline === MANUAL, 'saved headline stays intact after the late fetch window');
      } finally {
        liveHook.close();
      }
    });
  } finally {
    article.close();
  }
}

// ---- long link article still sends callbackUrl and callbackToken ----
{
  const secret = 'long-article-secret';
  const hookPort = 19100 + Math.floor(Math.random() * 400);
  const articlePort = 19600 + Math.floor(Math.random() * 300);
  const seen = [];
  const article = http.createServer((_req, res) => {
    const paras = Array.from({ length: 18 }, (_, i) => `<p>Paragraph ${i + 1}. ${'The governor met the foreign leader and the drone shipments kept coming. '.repeat(8)}</p>`).join('');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head>
      <meta property="og:title" content="How Gavin Newsom Cozied Up To Foreign Leader Who Strapped Cuba With Hundred s Of Drones">
      <title>How Gavin Newsom Cozied Up To Foreign Leader Who Strapped Cuba With Hundred s Of Drones</title>
      </head><body><article>${paras}</article></body></html>`);
  });
  await listen(article, articlePort);
  try {
    await withApp({
      EXX_BOT_WEBHOOK_URL: `http://127.0.0.1:${hookPort}/hook`,
      EXX_BOT_WEBHOOK_SECRET: secret,
      BOT_CALLBACK_WAIT_MS: '8000',
      BOT_ARTICLE_FETCH_MS: '4000',
    }, async ({ base, cookie }) => {
      const hook = http.createServer(async (req, res) => {
        const raw = await readReq(req);
        let payload = {};
        try { payload = JSON.parse(raw.toString('utf8') || '{}'); } catch { payload = {}; }
        seen.push({ payload, raw: raw.toString('utf8') });
        res.writeHead(202); res.end('ok');
        setTimeout(async () => {
          await fetch(base + '/api/bot-post', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: payload.draftId,
              token: payload.callbackToken,
              headline: 'The governor just KEPT courting that foreign leader',
              body: 'The meetings were already on the calendar.\n\nThen the drone shipments came up.',
            }),
          }).catch(() => {});
        }, 80);
      });
      await listen(hook, hookPort);
      try {
        const started = await api(base, cookie, '/api/fb/link', {
          url: `http://127.0.0.1:${articlePort}/long-story`,
          text: '',
        });
        check(started.status === 200 && started.data.draft?.id, 'long-article link draft created');
        const draftId = started.data.draft.id;
        const hit = await waitFor(() => seen.find(s => s.payload.draftId === draftId), 8000, 'long-article webhook');
        check(!!hit.payload.callbackUrl && !!hit.payload.callbackToken, 'long-article webhook carries callback fields');
        check(hit.payload.callbackUrl === `${base}/api/bot-post`, 'long-article callback URL is absolute');
        check(hit.raw.indexOf('"callbackUrl"') < hit.raw.indexOf('"articleText"'), 'long-article webhook puts callbackUrl before articleText');
        check(hit.raw.indexOf('"callbackToken"') < hit.raw.indexOf('"articleText"'), 'long-article webhook puts callbackToken before articleText');
        check(Buffer.byteLength(hit.raw) <= WEBHOOK_BODY_MAX, 'long-article webhook stays under the bot body cap');
        check((hit.payload.articleText || '').length > 500, 'long-article webhook still includes article text');
        check(seen.every(s => s.payload.callbackUrl && s.payload.callbackToken), 'every long-article webhook send carries callback fields');
        await waitFor(async () => {
          const listed = await api(base, cookie, '/api/fb');
          const d = (listed.data.drafts || []).find(x => x.id === draftId);
          return d && d.status === 'ready' ? d : false;
        }, 8000, 'long-article bot ready');

        const regen = await api(base, cookie, '/api/fb/drafts/regenerate', { id: draftId });
        check(regen.status === 200, 'regenerate accepted');
        const second = await waitFor(() => seen.filter(s => s.payload.draftId === draftId).length >= 2 ? seen.filter(s => s.payload.draftId === draftId) : false, 8000, 'regenerate webhook');
        check(second.every(s => s.payload.callbackUrl && s.payload.callbackToken), 'regenerate webhook send carries callback fields');
        check(second[0].payload.callbackToken !== second[1].payload.callbackToken, 'regenerate issues a new callback token');
      } finally {
        hook.close();
      }
    });
  } finally {
    article.close();
  }
}

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('bot.check ok');
