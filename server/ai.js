// AI writing via any OpenAI-compatible Chat Completions API (xAI by default).
import { cfg, has } from './env.js';
import { STYLE_FINDINGS, SHORT_EXAMPLES, LONG_EXAMPLES, RULES_SHORT, RULES_LONG, CENSOR } from './style.js';
import { finishPost, fbNeedsRewrite, parseFacebookDraft } from './fbstyle.js';

export async function chat(messages, opts = {}) {
  // xAI sometimes answers 429 "at capacity" or 503 for a few seconds: wait and try twice more before giving up.
  for (let i = 0; ; i++) {
    try { return await chatOnce(messages, opts); }
    catch (e) { if (i >= 2 || !/AI API (429|500|502|503)/.test(String(e.message))) throw e; await new Promise(r => setTimeout(r, 4000 * (i + 1))); }
  }
}
async function chatOnce(messages, { json = false, temperature = 0.8, max_tokens = 1200 } = {}) {
  if (!has.ai) { const e = new Error('AI_API_KEY is missing in .env'); e.code = 'NO_AI'; throw e; }
  const body = { model: cfg.aiModel, messages, temperature, max_tokens };
  if (json) body.response_format = { type: 'json_object' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetch(cfg.aiBase + '/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.aiKey },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`AI API ${r.status}: ${d.error?.message || d.error || JSON.stringify(d).slice(0, 200)}`);
    return (d.choices?.[0]?.message?.content || '').trim();
  } finally { clearTimeout(t); }
}

function parseJson(s) {
  try { return JSON.parse(s); } catch { /* fallthrough */ }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* */ } }
  return null;
}

const SYSTEM = `You write X posts for @EXXAlerts, a fast-breaking news account with ~600K followers.
Write tight, sharp, and concrete. Cut filler. Keep every real name, age, exact figure, and vivid detail.
${STYLE_FINDINGS}`;

const OPENER = /^(ALERT|NEW|BREAKING|UPDATE):/;
const HYPE = /\b(shocking|unbelievable|insane|crazy|horrifying|you won't believe|must see|jaw-dropping)\b/i;
const BLAND_LEAD = /^(Police|Authorities|Officials|Investigators|Prosecutors|Deputies|Sheriffs?) (say|said|says|announced|have|has|confirmed|reported)\b/i;

// ---- Post cleanup and headline-reuse check ----
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/gu;
export function cleanPost(text, mode) {
  let t = text.replace(/^```[\s\S]*?\n|```$/g, '').trim();
  if (/^["“]/.test(t) && /["”]$/.test(t)) t = t.slice(1, -1).trim(); // only unwrap a fully quoted reply
  t = t.replace(/^(short|long) post:\s*/i, '');
  t = t.replace(EMOJI, '').replace(/(^|\s)#[\p{L}\d_]+/gu, '$1').replace(/https?:\/\/\S+/g, '').replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
  if (!OPENER.test(t)) t = 'ALERT: ' + t.replace(/^[A-Z]{3,12}:\s*/, '');
  for (const [re, to] of CENSOR) t = t.replace(re, to);
  if (mode === 'short') t = t.replace(/\s*\n+\s*/g, ' ');
  else {
    t = t.replace(/,?\s*(according to|reported by|per)\s+(the\s+)?[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|tv|news)\b/gi, '');
    t = t.split(/\n+/).map(x => x.trim()).filter(x => x && !/^[\w\s.]*\.(com|org|net|tv)\s+(reported|reports)[^.]*\.?$/i.test(x)).join('\n\n');
    t = t.replace(/\n\n[—–-]\s*[A-Z][\w .&'’]{1,40}\.?$/, '').replace(/\s+[—–]\s*[A-Z][\w .&'’]{1,40}\.$/, '');
  }
  return polish(t, mode);
}

// ---- Mechanical style fixes, matching how @EXXAlerts writes (applied outside quotes only) ----
const STATES = 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming';
const NUM = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const MON_ABBR = { 'Jan.': 'January', 'Feb.': 'February', 'Aug.': 'August', 'Sept.': 'September', 'Sep.': 'September', 'Oct.': 'October', 'Nov.': 'November', 'Dec.': 'December' };
// Run fn on the text outside quotation marks only.
function outsideQuotes(t, fn) {
  return t.split(/(“[^”]*”|"[^"\n]*")/).map((part, i) => i % 2 ? part : fn(part)).join('');
}
// Drop a body paragraph that mostly repeats another one (e.g. a paraphrase right before the same words in quotes).
const sig = p => new Set(p.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 3));
function dedupe(body) {
  const keep = body.map(() => true);
  for (let i = 0; i < body.length; i++) for (let j = i + 1; j < body.length; j++) {
    if (!keep[i] || !keep[j]) continue;
    const a = sig(body[i]), b = sig(body[j]); const small = Math.min(a.size, b.size);
    if (small < 6) continue;
    const shared = [...a].filter(w => b.has(w)).length;
    if (shared / small >= 0.6) { const qi = /["“]/.test(body[i]), qj = /["“]/.test(body[j]); keep[qi && !qj ? j : i] = false; }
  }
  return body.filter((_, k) => keep[k]);
}
export function polish(t, mode) {
  const fix = x => {
    // Numerals for numbers ("3 children", "5 men"); not "one", which reads oddly as "1 of his computers".
    x = x.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)\b(?![- ](year|month|week|day)s?-old\b)/gi, w => String(NUM[w.toLowerCase()]));
    x = x.replace(/\b(\d+)-year-old\b/g, '$1-year-old');
    // Vague dates and no clock times.
    for (const [a, b] of Object.entries(MON_ABBR)) x = x.split(a + ' ').join(b + ' ');
    x = x.replace(new RegExp(`\\b([Oo])n the (?:morning|afternoon|evening|night) of (${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?(,? \\d{4})?`, 'g'), (m, o, mo, y) => `${o === 'O' ? 'I' : 'i'}n ${mo}${y ? ' ' + y.replace(/^,? /, '') : ''}`);
    x = x.replace(new RegExp(`\\b([Oo])n (?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),? )?(${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?,? (\\d{4})`, 'g'), (m, o, mo, y) => `${o === 'O' ? 'I' : 'i'}n ${mo} ${y}`);
    x = x.replace(new RegExp(`\\b([Oo])n (?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),? )?(${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?\\b`, 'g'), (m, o, mo) => `${o === 'O' ? 'I' : 'i'}n ${mo}`);
    x = x.replace(new RegExp(`\\b(${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?, (\\d{4})`, 'g'), '$1 $2').replace(new RegExp(`\\b(${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?\\b`, 'g'), '$1');
    const clock = /,?\s*(?:(?:at|around|about|shortly (?:before|after)|just (?:before|after)|before|after|by)\s+(?:about\s+)?)?\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am\b|pm\b)/gi;
    x = x.replace(clock, (m, off, all) => { const rest = all.slice(off + m.length); return /\.$/.test(m) && (rest === '' || (/^\s+[A-Z“"]/.test(rest) && !/^\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|morning|afternoon|evening|night)\b/.test(rest))) ? '.' : ''; });
    // "said," not "stated," before a quote.
    x = x.replace(/\bstated\b(?=[^.“"]{0,60}[,:]\s*$)/g, 'said');
    x = x.replace(/!+/g, '.');
    x = x.replace(/^(?:It is (?:important|worth) (?:to note|noting) that |It should be noted that |According to reports,?\s+|In a shocking turn of events,?\s+)/i, '');
    return x.replace(/ {2,}/g, ' ').replace(/ ,/g, ',').replace(/ \.(?!\d)/g, '.');
  };
  const paras = t.split(/\n\n/);
  let out = paras.map(p => outsideQuotes(p, fix));
  // The headline names only a state or region: "in Beverly Hills, California" -> "in California".
  const st = new RegExp(`\\b(in|at|near|from|of) (?:[A-Z][\\w.'’-]*(?: [A-Z][\\w.'’-]*){0,3}), (${STATES})\\b`, 'g');
  out[0] = out[0].replace(st, (m, prep, state) => `${/^(at|near)$/.test(prep) ? 'in' : prep} ${state}`).replace(new RegExp(`(^|: |\\s)(?:[A-Z][\\w.'’-]*(?: [A-Z][\\w.'’-]*){0,2}), (${STATES}) (man|woman|teen|boy|girl|mother|father|police|officer|teacher|deputy|couple|family|student)\\b`, 'g'), '$1$2 $3');
  if (mode !== 'short') {
    // One sentence per paragraph: split a paragraph without quotes that runs 2+ sentences, as long as the post stays at 8 paragraphs or fewer.
    const body = [];
    for (const p of out.slice(1)) {
      const parts = /["“”]/.test(p) ? [p] : p.split(/(?<=[a-z0-9)]\.)\s+(?=[A-Z0-9])/);
      if (parts.length > 1 && parts.every(x => x.length > 20) && out.length + body.length + parts.length <= 9) body.push(...parts); else body.push(p);
    }
    out = [out[0], ...dedupe(body)];
  }
  return out.join(mode === 'short' ? ' ' : '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
}
const words = s => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
export function headlineOverlap(post, headline) {
  const p = words(post).join(' ');
  const h = words(headline);
  let longest = 0;
  for (let i = 0; i < h.length; i++) for (let j = h.length; j > i + longest; j--) if (p.includes(h.slice(i, j).join(' '))) { longest = j - i; break; }
  return longest; // longest run of consecutive headline words reused
}

export function headlineNeedsWork(headline, sourceTitle = '') {
  const raw = String(headline || '').trim();
  const body = raw.replace(OPENER, '').trim();
  const wc = body.split(/\s+/).filter(Boolean).length;
  if (!OPENER.test(raw) || wc < 8 || wc > 24) return true;
  if (/[!?]/.test(body) || HYPE.test(body) || BLAND_LEAD.test(body)) return true;
  if (sourceTitle && headlineOverlap(raw, sourceTitle) >= 5) return true;
  return false;
}

const digits = t => [...String(t).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map(m => m[0].replace(/,/g, ''));
const quoted = t => [...String(t).matchAll(/[“"]([^”"\n]{10,})[”"]/g)].map(m => m[1].replace(/\s+/g, ' ').trim().toLowerCase());
const agesIn = t => [...String(t).matchAll(/\b(\d{1,3})-year-old\b|\b[A-Z][a-z]+(?:\s+[A-Z][a-z'.-]+)+,\s*(\d{1,3}),/g)].map(m => m[1] || m[2]);
const fullNames = t => [...String(t).matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z'.-]+)+\b/g)].map(m => m[0]);
function bodyText(t, mode) {
  if (mode === 'short') return String(t || '');
  const parts = String(t || '').split(/\n\n/);
  return parts.slice(1).join('\n\n') || String(t || '');
}
const keyFigures = t => {
  const src = String(t || '');
  return [
    ...[...src.matchAll(/\$\d[\d,]*(?:\.\d+)?/g)].map(m => m[0].replace(/[$,]/g, '')),
    ...[...src.matchAll(/\b(?:19|20)\d{2}\b/g)].map(m => m[0]),
    ...[...src.matchAll(/\b\d{3,}\b/g)].map(m => m[0]),
    ...[...src.matchAll(/\b(\d[\d,]*)\s*(?:years?|months?|kids|children|men|women|people|feet|MPH|mph)\b/gi)].map(m => m[1].replace(/,/g, '')),
  ];
};
// Copyedit must keep every figure. Tighten may drop procedural counts, but names, ages, quotes, and story figures stay.
export function factsSurvive(before, after, mode = 'long', { strictDigits = true } = {}) {
  const src = String(before || ''), out = String(after || '');
  if (!out) return false;
  const afterDigits = new Set(digits(out));
  const need = strictDigits ? digits(src) : keyFigures(src);
  if (need.some(n => n && !afterDigits.has(n) && !out.replace(/,/g, '').includes(n))) return false;
  const afterAges = new Set(agesIn(out));
  if (agesIn(src).some(a => !afterAges.has(a) && !afterDigits.has(a))) return false;
  const hay = out.toLowerCase();
  if (quoted(src).some(q => !hay.includes(q.slice(0, 48)))) return false;
  const body = bodyText(src, mode);
  if (fullNames(body).some(n => !out.includes(n) && !out.includes(n.split(' ').slice(-1)[0]))) return false;
  return true;
}

export function assemblePostPrompt(item, mode, art, { instructions = '' } = {}) {
  const isShort = mode === 'short';
  const outlet = (item.kind === 'x' || item.kind === 'trend' || /\.(com|org|net|tv|news)$/i.test(item.src || '')) ? '' : item.src; // never credit a bare website name
  return [
    isShort ? RULES_SHORT : RULES_LONG,
    '',
    isShort ? 'Examples of real high-performing @EXXAlerts short posts:\n' + shortExamplesFor(item).map(s => '- ' + s).join('\n')
      : 'Real @EXXAlerts long posts. Match their voice, rhythm, and paragraph shape. Keep the same concrete detail, but write tighter: about 450-750 characters, headline plus 4-6 one-sentence paragraphs. Never copy their facts, and follow the rules above where an example differs (e.g. exact dates, a city in the headline):\n\n' + examplesFor(item).join('\n\n---\n\n'),
    '',
    'MATERIAL:', material(item, art),
    '',
    outlet ? (isShort ? `Source outlet (credit it at the end only if the claim is surprising or exclusive): ${outlet}` : `Source outlet: ${outlet}. Do not mention the outlet or any website in the post; name the agencies, officials or documents that said things instead.`) : (item.kind === 'x' ? 'This came from another X account: do not cite that account by @handle.' : 'Do not credit any outlet or website.'),
    art?.newsroomNote ? 'Context: this is a factual news report about a public criminal case (charges, trial, sentencing) as published by police, courts or the Department of Justice. Report it the way a newspaper would: plain, clinical wording, no graphic description, explicit words asterisked.' : '',
    instructions ? `Extra instructions from the editor: ${instructions}` : '',
    '',
    `Write ONE ${isShort ? 'short' : 'long'} post. Output only the post text, nothing else.`,
  ].join('\n');
}

export function material(item, art) {
  const lines = [`Source: ${item.src}${item.kind === 'x' ? ' (an X account, not a news outlet)' : item.kind === 'trend' ? ' (a trending topic, not a finished news article)' : ''}`, `Headline: ${item.title}`];
  if (item.summary) lines.push(`Summary: ${item.summary}`);
  if (item.kind === 'trend' && item.volume) lines.push(`Volume (from the named source only): ${item.volume}`);
  if (item.kind === 'trend') lines.push('Rules for trends: only use the material above. Do not invent incidents, names, ages, locations, or counts. If the facts are thin, write a cautious hook that the topic is trending, not a news story with details you do not have. Do not cite Google Trends or "Facebook trend" as if it were a news outlet.');
  if (art?.description && art.description !== item.summary) lines.push(`Description: ${art.description}`);
  if (art?.paragraphs?.length) lines.push('Article text:\n' + art.paragraphs.join('\n'));
  if (art?.coverage?.paragraphs?.length) lines.push(`Other coverage of the same case (${art.coverage.src}${art.coverage.date ? ', published ' + art.coverage.date : ''}; it may be older than the headline, so the headline's news, e.g. a sentence or verdict, wins where they differ):\n` + art.coverage.paragraphs.join('\n'));
  if (art?.research) lines.push('Research notes gathered from other reporting on this same story (facts only, with sources):\n' + art.research);
  if (item.loc) lines.push(`Location: ${item.loc}`);
  return lines.join('\n');
}

// Leave out any example about the same story, so the model writes from the material instead of copying an old post.
const sigWords = t => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 5));
function examplesFor(item) {
  const h = sigWords(item.title);
  return LONG_EXAMPLES.filter(ex => [...sigWords(ex.split('\n')[0])].filter(w => h.has(w)).length < 4);
}

function shortExamplesFor(item) {
  const h = sigWords(item.title);
  return SHORT_EXAMPLES.filter(ex => [...sigWords(ex)].filter(w => h.has(w)).length < 3);
}

// ---- Web research (xAI Responses API + web_search) for stories whose article can't be read ----
export async function research(item, known = '') {
  const first = await researchOnce(item, known);
  return first ?? researchOnce(item, known); // one retry: the search agent sometimes errors or refuses on crime stories
}
async function researchOnce(item, known = '') {
  if (!has.ai || !/x\.ai/.test(cfg.aiBase)) return null;
  const prompt = `Find the news reporting about this specific story and return a fact sheet for a reporter.
Headline: ${item.title}
Outlet: ${item.src}${item.url && !/news\.google\.com/.test(item.url) ? '\nLink: ' + item.url : ''}
${known ? 'Already known:\n' + known.slice(0, 1500) + '\n' : ''}
Search the web (local TV and newspaper sites, police, sheriff and court pages, and justice.gov press releases for federal cases).
Return plain text only:
- Every concrete fact about THIS story: full names, ages, hometowns, relationships, jobs; what happened in order; how it was discovered; key evidence; charges; verdict and sentence; current status.
- Direct quotes copied word for word, each with who said it and where.
- Keep dates as they appear in the sources.
- Last line: "Sources:" followed by the URLs you used.
Only include facts the sources state about this exact case. No commentary, no guessing.
Use plain, clinical newsroom wording for sexual or violent crimes (no graphic description; write s*x, s*xual, r*pe with an asterisk). If you cannot find reporting on this exact story, reply only: NOT FOUND`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetch(cfg.aiBase + '/responses', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.aiKey },
      body: JSON.stringify({ model: cfg.aiModel, input: [{ role: 'user', content: prompt }], tools: [{ type: 'web_search' }], max_output_tokens: 2500 }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.warn('research failed:', r.status, d.error?.message || ''); return null; }
    const text = (d.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('\n').trim() || String(d.output_text || '').trim();
    if (!text || /^NOT FOUND/i.test(text) || text.length < 200) return null;
    return text.slice(0, 12000);
  } catch (e) { console.warn('research error:', String(e.message || e)); return null; }
  finally { clearTimeout(t); }
}

// A last copyedit in the account's house style. Filler may be cut; names, ages, figures, and quotes must survive, or it is thrown away.
async function copyedit(text, mode) {
  const ask = `Copyedit this @EXXAlerts ${mode} post so it is tighter and matches the house style.
Keep every name, age, dollar/count figure, location, charge, vivid concrete detail, and exact quote.
You MAY cut filler, redundant qualifiers, throat-clearing, and extra clauses. Do not add facts. Do not invent. Do not drop the outcome or a strong closing quote.
${mode === 'short'
    ? 'Keep it one line, about 110-150 characters. Keep an outlet credit if the draft already has one (" — Outlet." or ", according to Outlet.").'
    : 'Keep the headline plus 4-6 one-sentence body paragraphs, about 450-750 characters. End on the outcome/status or a strong standalone quote. No trailing outlet tag.'}
Mechanics:
1. Add the Oxford comma in every list of 3 or more items ("cocaine, fentanyl, and a ledger"; "Smith, Jones, and Brown"; "ages 5, 3, and 1").
2. Numerals for numbers outside quotes ("3 children", "5 men", "1-year-old", "2 kids"), except "one of ...".
3. The headline (first line) must not contain the age of anyone, the name of an ordinary private person, or a city, county, venue or pier name; replace those with the role ("Man", "Florida man", "Mother", "Judge", "17-year-old", "Accused wife-killer") or the state or region the post already mentions. KEEP famous public figures by name (politicians, celebrities, their family members, e.g. "Paul Pelosi", "Trump") and KEEP a name that is itself the twist of the story (e.g. someone legally named "Captain America"). If the headline is bland, inverted-pyramid, or over 22 words, rewrite it as one flat role-led sentence that stacks the twist with after/when/while/as. KEEP famous names. If unsure, leave a factual headline as it is.
4. Delete any quote that is not in English. Attribute each remaining quote to the exact speaker named in the draft.
5. Keep the paragraph breaks (blank lines). Each long-post paragraph stays one sentence.
6. Remove a repeated place phrase (e.g. "in California ... in California" in the headline).
7. Spell US state names out. Use "allegedly" for unconvicted claims if the draft already treats the claim as alleged. No "!", no hype words, no rhetorical questions, no hashtags, no emojis.
Output only the post.

POST:
${text}`;
  try {
    const out = cleanPost(await chat([{ role: 'user', content: ask }], { temperature: 0.1, max_tokens: 1200 }), mode);
    const minLen = Math.max(mode === 'short' ? 70 : 180, Math.floor(text.length * 0.45));
    if (OPENER.test(out) && out.length >= minLen && out.length <= text.length * 1.06 && factsSurvive(text, out, mode) && (mode === 'short' || out.split('\n\n').length >= 2)) return out;
  } catch { /* keep the draft */ }
  return text;
}

export async function generatePost(item, mode, art, opts = {}) {
  try { return await generateOnce(item, mode, art, opts); }
  catch (e) {
    // xAI refuses some requests with a 403 when the material is graphic (e.g. child-abuse cases).
    // Retry with less material: first without the web research notes, then without the other coverage.
    if (!/AI API 403/.test(String(e.message)) || !art) throw e;
    const tries = [{ ...art, newsroomNote: true }]; // same facts, with an explicit newsroom framing
    if (art.research) tries.push({ ...art, research: null, researchRefused: true });
    if (art.coverage?.paragraphs?.length) tries.push({ ...art, research: null, coverage: null, researchRefused: !!art.research });
    for (const a of tries) {
      try { const r = await generateOnce(item, mode, a, opts); r.material.retriedAfterRefusal = true; return r; }
      catch (e2) { if (!/AI API 403/.test(String(e2.message))) throw e2; }
    }
    throw e;
  }
}

async function generateOnce(item, mode, art, { instructions = '' } = {}) {
  const isShort = mode === 'short';
  const prompt = assemblePostPrompt(item, mode, art, { instructions });
  const run = async extra => cleanPost(await chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt + (extra || '') }], { temperature: 0.7, max_tokens: isShort ? 300 : 1200 }), mode);
  let text = await run();
  let overlap = headlineOverlap(isShort ? text : text.split('\n')[0], item.title);
  if (overlap >= 5) {
    text = await run(`\n\nYour previous attempt reused ${overlap} consecutive words from the headline: "${text}". Rewrite with a completely different hook and different wording.`);
    overlap = headlineOverlap(isShort ? text : text.split('\n')[0], item.title);
  }
  const longHead = isShort ? '' : text.split('\n')[0];
  if (!isShort && (text.length > 750 || text.split('\n\n').length > 7 || headlineNeedsWork(longHead, item.title))) {
    // Real @EXXAlerts long posts cluster around 656 characters; cut filler, keep the story.
    const why = [
      text.length > 750 ? `too long (${text.length} characters)` : '',
      text.split('\n\n').length > 7 ? `too many paragraphs (${text.split('\n\n').length})` : '',
      headlineNeedsWork(longHead, item.title) ? 'headline is bland, too long, or not a role-led hook' : '',
    ].filter(Boolean).join('; ');
    const tight = cleanPost(await chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: `${RULES_LONG}\n\nThis draft needs a tighter rewrite (${why}). Rewrite it to about 450-750 characters: a sharp role-led headline of about 15-22 words, then 4-6 body paragraphs of ONE sentence each. Keep every name, age, dollar/count figure that is part of the story, the most vivid concrete details, the single best quote word for word, and the outcome or a strong quote as the last line. Drop procedural detail (statute names, street addresses, clock times, fines, extra agencies, extra quotes, count-by-count charge lists). Do not add any fact that is not in the draft. Output only the post.\n\nDRAFT:\n${text}` }], { temperature: 0.4, max_tokens: 900 }), mode);
    if (tight.length >= 300 && factsSurvive(text, tight, 'long', { strictDigits: false }) && (tight.length < text.length || headlineNeedsWork(longHead, item.title))) {
      text = tight;
    }
  }
  text = await copyedit(text, mode);
  if (isShort && text.length > 165) {
    const short = cleanPost(await chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: `${RULES_SHORT}\n\nShorten this to 110-150 characters, same opener and hook, keep every key figure and any outlet credit. Cut filler only.\n${text}` }], { temperature: 0.3, max_tokens: 200 }), 'short');
    if (short.length >= 70 && short.length < text.length && factsSurvive(text, short, 'short', { strictDigits: false })) text = short;
  }
  return { text, overlap, thin: !art?.paragraphs?.length && !item.summary && !art?.coverage?.paragraphs?.length && !art?.research,
    material: { articleChars: (art?.paragraphs || []).join(' ').length, articleBlocked: !!art?.blocked, coverage: art?.coverage?.url || '', coverageChars: (art?.coverage?.paragraphs || []).join(' ').length, coverageTried: (art?.coverage?.tried || []).map(t => t.src + ': ' + (t.error || (t.status + ' ' + t.chars + ' chars'))), researched: !!art?.research, researchChars: (art?.research || '').length } };
}

// ---- Local column: AI picks the stories most like what performs on @EXXAlerts ----
export async function pickLocal(cands, { want = 15, already = [] } = {}) {
  const list = cands.slice(0, 160);
  const prompt = `${STYLE_FINDINGS}

Below are fresh local news headlines (index | source | headline). Pick the ${want} that would perform best as @EXXAlerts posts:
unique, surprising, shareable local stories with a strong hook (bodycam/911/video, bizarre crime, outrage, irony, heroics, viral moments, notable arrests).
Skip duplicates of the same incident, routine items (weather, school board, sports scores, obituaries), opinion pieces, and anything already covered: ${already.slice(0, 40).join(' || ') || 'none'}.

${list.map((c, i) => `${i} | ${c.src} | ${c.title}`).join('\n')}

Return JSON: {"picks":[{"i":<index>,"loc":"City, ST","why":"<max 14 words: why it fits EXXAlerts>","video":<true if footage likely exists>}]} ordered best first.`;
  const out = parseJson(await chat([{ role: 'system', content: 'You are a sharp social news editor. Reply with JSON only.' }, { role: 'user', content: prompt }], { json: true, temperature: 0.3, max_tokens: 2000 }));
  const picks = (out?.picks || []).filter(p => Number.isInteger(p.i) && list[p.i]);
  return picks.map(p => ({ ...list[p.i], loc: String(p.loc || '').slice(0, 40), why: String(p.why || '').slice(0, 140), video: !!p.video }));
}

// ---- Video helper: footage ideas (searches the editor runs themselves) ----
export async function footagePlan(item, instructions, draft) {
  const prompt = `An editor wants to make a short video for this @EXXAlerts post.
Story source: ${item.src}
Headline: ${item.title}
Link: ${item.url}
Draft post: ${draft || '(none yet)'}
Editor's instructions: ${instructions}

You CANNOT browse or download. Give a practical plan. Return JSON:
{"queries":["<3-6 precise search queries to find the footage, e.g. agency name + 'bodycam' + date/place>"],
 "where":["<3-5 places the official footage is usually published, e.g. the police department's YouTube or X account, the local TV station that broke it; name them, no URLs>"],
 "captions":["<3-5 short on-screen caption lines for the video, factual, from the material only, no emojis>"],
 "notes":"<one or two sentences: rights/attribution reminders and what to look for>"}`;
  const out = parseJson(await chat([{ role: 'system', content: 'You are a news video producer. Reply with JSON only. Never invent facts or URLs.' }, { role: 'user', content: prompt }], { json: true, temperature: 0.4, max_tokens: 900 }));
  return out || { queries: [], where: [], captions: [], notes: '' };
}

// ---- Trending: rank topics for @EXXAlerts, optionally per platform. Never invent counts. ----
export async function pickTrends(list, { platform = 'x', sourceName = '', want = 10 } = {}) {
  const plat = platform === 'facebook' ? 'Facebook' : platform === 'instagram' ? 'Instagram' : 'X';
  const prompt = `You are the editor of @EXXAlerts, a US breaking-news account (politics, crime/police, viral incidents, emergencies).
Below are live trending topics from ${sourceName || 'a public trends source'} (index | topic | volume if the source provided it | related headlines).
Pick up to ${want} that would perform best as @EXXAlerts posts on ${plat}.
Keep: breaking news, US politics, crime/police, viral incidents, emergencies.
Skip sports, celebrity, entertainment and shopping fluff unless the volume is genuinely huge.
For Instagram, slightly prefer visual/viral incidents. For Facebook, slightly prefer widely discussed news. For X, prefer fast-breaking hooks.
Do NOT invent or change any volume numbers. If volume is blank, leave it blank and do not guess.
Return JSON: {"picks":[{"i":<index>,"why":"<max 14 words: why it fits @EXXAlerts on ${plat}>"}]} ordered best first.

${list.map((c, i) => `${i} | ${c.title} | ${c.volume || '—'} | ${c.news || ''}`).join('\n')}`;
  const out = parseJson(await chat([{ role: 'system', content: 'You are a sharp social news editor. Reply with JSON only. Never invent statistics.' }, { role: 'user', content: prompt }], { json: true, temperature: 0.3, max_tokens: 1200 }));
  return (out?.picks || []).filter(p => Number.isInteger(p.i) && list[p.i]);
}

// ---- American Patriot News long Facebook posts (story voice, not the X house style) ----
export const FB_SYSTEM = `You write Facebook posts for the American Patriot News page.
Voice: a storyteller talking to a friend. Compact, animated, conversational. Never a wire-service lead, never a news summary, never a dry recap of an X post, never corporate, never AI-sounding.
Tell the story in short paragraphs a phone reader can swipe through. Each paragraph should pull the reader into the next.
Line 1 is a concrete hook headline in sentence case, with 1 or 2 ALL-CAPS emphasis words where they punch.
You only use facts from the material. You never invent names, ages, numbers, quotes, or outcomes.
Always censor cuss words, sexual words, and sensitive words with asterisks in the headline and every paragraph, including inside direct quotes. Keep the rest of each word and the original capitalization: s*x, s*xual, s*xually, s*xuality, s*xes, sh*t, sh*tty, bullsh*t, f*ck, f*cking, f*cked, f*cker, motherf*cker, r*pe, r*ped, r*ping, r*pist, r*pists, b*tch, b*tches, b*tching, b*tchy, p*rn, p*rno, p*rnography, p*rnographic, su*cide, su*cidal, a*shole, d*ck, p*ssy, c*nt, wh*re, sl*t, pr*stitute, pr*stitution, ped*phile, mol*st, mol*sted, mol*station, and similar words of that kind.
Write the post as plain text: hook headline on line 1, a blank line, then short paragraphs separated by blank lines.`;

export const FB_EXAMPLES = `EXAMPLE (match the voice, pacing, turning points, and punch, never the facts):
Smugglers covered a 40-foot boat in Christmas lights to sneak 19 people into California, and the Coast Guard saw RIGHT through it

Hours before San Diego's holiday boat parade was set to light up the harbor on December 13, a 40-foot vessel cruised toward the coast off Point Loma covered in Christmas lights.

To anyone glancing from shore, it looked like just another festive entry getting ready for the show.

The U.S. Coast Guard was not fooled.

Crews intercepted the decorated boat off Point Loma and boarded it before it ever reached the harbor. Inside, they found 19 illegal immigrants packed aboard.

"They were attempting to blend into a holiday boat parade," the Department of Homeland Security said on X.

Every single one of the 19 people on board was arrested.

And that boat was not an isolated case.

Between December 1 and December 15 alone, the Coast Guard apprehended 67 illegal migrants across multiple interdictions off Southern California, handing all 67 over to Border Patrol custody.

Lt. Cmdr. Ellis James called maritime smuggling "inherently dangerous," saying Coast Guard crews stay focused on disrupting those operations, enforcing the law, and "safeguarding lives at sea."

Coast Guard Capt. Jason Hagen has warned that tighter enforcement on land pushes cartels out onto the water, noting, "there is no border wall in the ocean."

This time, though, a string of Christmas lights was not enough to slip past the Coast Guard.

EXAMPLE:
House voted to OVERRULE Trump on the release of the Epstein files!

President Trump had just said no.

With one veto, he tried to stop the Epstein Files Transparency Act II from becoming law and keep those files from moving forward.

On Capitol Hill, that is usually where a bill dies. Overriding a president takes two thirds of the House, a bar so high that most efforts never even get close.

This one did not just clear it. It blew past it.

Lawmakers from both parties lined up on the same side, turning what looked like a final block into a fast and very public fight over transparency.

Then the vote came in, 415 to 5, only hours after Trump blocked it.

That margin tells the story. Five votes against, hundreds for, and a clear message that the House was not willing to let the veto stand.

The override now puts the pressure squarely on what happens next for the Epstein files, and whether the push for release keeps moving despite the president's objection.

EXAMPLE:
Xi Jinping makes unexpected move and stays to have a SECOND DINNER with Trump!

President Trump shared the update himself, and the detail that stood out was not something on a formal schedule.

This was supposed to be a visit with a clear ending. Xi Jinping comes to Florida, the two leaders meet face to face, and then the Chinese leader heads back home.

Trump said that is exactly what he expected to happen. He figured Xi would want to get on a plane and fly back to China.

It would have been the normal move, and nobody would have thought twice about it.

But that is not how tonight is ending.

Xi agreed to stay for a second dinner with Trump tonight in Florida, adding more time together after the visit could have already been over.

That is why this matters. Leaders at this level do not add hours to a trip like this for no reason. Extra time at the table means more conversation, more direct talk, and a visit that is lasting longer than even Trump expected.

He could have flown home. He chose to stay for dinner instead.`;

export const FB_RULES = `Write ONE Facebook post as plain text.
Line 1 is the hook headline. Then a blank line. Then 8 to 12 short paragraphs, each separated by a blank line.
Rules:
- Total length 150 to 300 words, sweet spot 175 to 245, counting the headline.
- 8 to 12 very short paragraphs after the headline. Each paragraph is 1 or 2 sentences. Separate paragraphs with blank lines. No walls of text.
- Line 1 is one original, concrete hook headline. Never copy the source headline. Sentence case: capitalize the first word, proper names, and acronyms only. Never capitalize every word. ALWAYS use 1 or 2 ALL-CAPS emphasis words where they punch (RIGHT, OVERRULE, SECOND, NEVER, FROZE). A headline with zero ALL-CAPS emphasis words is a miss. Do not write a dry straight-news lead such as "The Trump Justice Department just put Texas on notice...". Avoid vague teaser hooks like "HOLD ON!" or "ARE YOU SERIOUS!?".
- This is a STORY, not a news article. Paragraph 2 is the opening beat. NEVER open with an inverted-pyramid news lead ("On Friday...", "Officials announced...", "The City Council voted...", "Agriculture Secretary X sent...", "Texas faced a massive backlog..."). Open by setting a scene, a human stake, or an expectation that is about to be flipped. Example opening: "Hours before San Diego's holiday boat parade was set to light up the harbor on December 13, a 40-foot vessel cruised toward the coast off Point Loma covered in Christmas lights."
- If the source is an X post, retell the story. Do not rewrite the tweet as a news bulletin, and do not flatten it into a dry Justice Department recap.
- Tell the story in chronological order so each paragraph pulls the reader into the next. Include 2 to 3 short turning-point paragraphs that shift momentum (e.g. "The U.S. Coast Guard was not fooled.", "And that boat was not an isolated case.", "Then the vote came in, 415 to 5, only hours after Trump blocked it.", "But that is not how tonight is ending.").
- Keep those turning-point beats as their own short paragraphs. Do not bury them inside a longer summary paragraph.
- Save the sharpest reveal, number, or twist for 60 to 90 percent of the way through.
- Close on one punchy payoff line or pointed stake, not a dry summary. Examples of the right kicker energy: "This time, though, a string of Christmas lights was not enough to slip past the Coast Guard." / "He could have flown home. He chose to stay for dinner instead."
- Direct quotes must be word for word, except cuss, sexual, and sensitive words inside those quotes still get asterisks.
- NEVER use an em dash or an en dash. Use periods, commas, or parentheses.
- NO hashtags. NO emojis. NO outlet credit. NO author credit. NO "according to" a website. NO URLs.
- Always censor cuss words, sexual words, and sensitive words with asterisks in the headline and the body, including inside direct quotes. Keep the rest of each word and the original capitalization. Examples: sex -> s*x, sexual -> s*xual, sexually -> s*xually, sexuality -> s*xuality, sexes -> s*xes, shit -> sh*t, shitty -> sh*tty, bullshit -> bullsh*t, fuck -> f*ck, fucking -> f*cking, fucked -> f*cked, fucker -> f*cker, motherfucker -> motherf*cker, rape -> r*pe, raped -> r*ped, raping -> r*ping, rapist -> r*pist, rapists -> r*pists, bitch -> b*tch, bitches -> b*tches, bitching -> b*tching, bitchy -> b*tchy, porn -> p*rn, porno -> p*rno, pornography -> p*rnography, pornographic -> p*rnographic, suicide -> su*cide, suicidal -> su*cidal, asshole -> a*shole, dick -> d*ck, pussy -> p*ssy, cunt -> c*nt, whore -> wh*re, slut -> sl*t, prostitute -> pr*stitute, prostitution -> pr*stitution, pedophile -> ped*phile, molest -> mol*st, molested -> mol*sted, molestation -> mol*station. Do the same for similar words and every variation. Never leave those words uncensored.
- Use numerals for numbers. Do not invent a fact that is not in the material.
- Match the approved examples' cadence: conversational, specific, and punchy. Do not write a news summary.`;

function fbSourceTitle(item, art) {
  const title = String(item?.title || '').trim();
  if (title && title !== 'Reading link…') return title;
  return String(art?.title || art?.tweet || title || '').trim();
}

function fbMaterial(item, art) {
  const lines = [];
  if (item.kind === 'x') lines.push('This source is an X post. The post text below is the full post. Retell it as a Facebook story in the example voice. Do not paste it, and do not rewrite it as a dry news bulletin.');
  else lines.push('This source is a news article. Retell it in your own words. Do not paste it.');
  if (item.src) lines.push('Account or outlet (do not name the outlet or the author in the post): ' + item.src);
  if (item.dateText) lines.push('When it was posted: ' + item.dateText);
  lines.push('Source title or post text:\n' + (fbSourceTitle(item, art) || ''));
  if (art?.tweet && art.tweet !== item.title) lines.push('Full post:\n' + art.tweet);
  if (item.summary) lines.push('Summary:\n' + item.summary);
  if (art?.description) lines.push('Description:\n' + art.description);
  if (art?.paragraphs?.length) lines.push('Article text:\n' + art.paragraphs.join('\n\n'));
  if (art?.coverage?.paragraphs?.length) lines.push('Other reporting on the same story:\n' + art.coverage.paragraphs.join('\n\n'));
  if (art?.research) lines.push('Research notes:\n' + art.research);
  if (item.notes) lines.push('Editor notes pasted with the link:\n' + item.notes);
  if (item.extra) lines.push('Extra source material:\n' + item.extra);
  return lines.join('\n\n').slice(0, 22000);
}

const fbSig = t => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 5));
function fbExamplesFor(item, art) {
  const h = fbSig([item?.title, art?.title, item?.summary, art?.tweet, ...(art?.paragraphs || []).slice(0, 4)].filter(Boolean).join(' '));
  const blocks = FB_EXAMPLES.split(/\nEXAMPLE:\n/);
  const kept = blocks.filter(ex => {
    const head = ex.replace(/^EXAMPLE \(match[^\n]*\n/, '').split('\n')[0];
    const headHit = [...fbSig(head)].filter(w => h.has(w)).length;
    const bodyHit = [...fbSig(ex)].filter(w => h.has(w)).length;
    return headHit < 2 && bodyHit < 6;
  });
  return (kept.length ? kept : blocks).join('\nEXAMPLE:\n');
}

export function assembleFacebookPrompt(item, art) {
  return FB_RULES + '\n\n' + fbExamplesFor(item, art) + '\n\nMATERIAL:\n' + fbMaterial(item, art) + '\n\nWrite the post as plain text only. No JSON, no labels, no extra commentary.';
}

function fbRewriteWhy(post, sourceTitle) {
  const cmp = sourceTitle.split(/\s+/).length > 24 ? sourceTitle.split(/\s+/).slice(0, 16).join(' ') : sourceTitle.split('\n')[0];
  const overlap = headlineOverlap(post.headline, cmp);
  const reasons = fbNeedsRewrite(post, sourceTitle);
  if (overlap >= 6) reasons.push('headline copies the source');
  if (post.words < 150) reasons.push('Add the missing turns until you are between 175 and 245 words.');
  if (post.words > 300) reasons.push('Cut to between 175 and 245 words.');
  if (reasons.includes('news lead opening')) reasons.push('Open paragraph 2 on a scene, a human stake, or an expectation about to flip. Do not start with a news lead.');
  if (reasons.includes('headline missing ALL-CAPS emphasis') || reasons.includes('dry news headline')) {
    reasons.push('Rewrite line 1 as a concrete story hook with 1 or 2 ALL-CAPS emphasis words, like "the Coast Guard saw RIGHT through it".');
  }
  if (reasons.includes('missing turning-point beat')) {
    reasons.push('Keep 2 or 3 short turning-point paragraphs of their own, like "The U.S. Coast Guard was not fooled."');
  }
  return { overlap, reasons: [...new Set(reasons)] };
}

function betterFbPost(next, prev, sourceTitle) {
  if (!next?.headline || next.words < 40) return prev;
  if (!prev?.headline) return next;
  const a = fbRewriteWhy(next, sourceTitle).reasons.length;
  const b = fbRewriteWhy(prev, sourceTitle).reasons.length;
  if (a !== b) return a < b ? next : prev;
  const sweet = n => n >= 175 && n <= 245;
  if (sweet(next.words) !== sweet(prev.words)) return sweet(next.words) ? next : prev;
  return next.words >= 120 ? next : prev;
}

async function rewriteFacebookHeadline(post, sourceTitle) {
  const ask = `${FB_RULES}

Rewrite ONLY the hook headline for this American Patriot News post.
Keep it one original sentence-case line with 1 or 2 ALL-CAPS emphasis words.
Do not copy this source title: ${sourceTitle.split('\n')[0] || '(none)'}
Do not write a dry news lead.
Output only the headline.

CURRENT HEADLINE:
${post.headline}

POST:
${post.full}`;
  try {
    const raw = await chat([
      { role: 'system', content: FB_SYSTEM },
      { role: 'user', content: ask },
    ], { json: false, temperature: 0.7, max_tokens: 120 });
    const line = String(raw || '').split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
    if (!line) return post;
    return finishPost(line, post.paragraphs, sourceTitle);
  } catch {
    return post;
  }
}

export async function generateFacebookPost(item, art) {
  const sourceTitle = [fbSourceTitle(item, art), art?.tweet].filter(Boolean).join('\n');
  const ask = assembleFacebookPrompt(item, art);
  const once = async (extra, temperature = 0.85) => {
    const raw = await chat([
      { role: 'system', content: FB_SYSTEM },
      { role: 'user', content: ask + (extra || '') },
    ], { json: false, temperature, max_tokens: 1800 });
    const parsed = parseFacebookDraft(raw);
    const headline = String(parsed.headline || '').slice(0, 400);
    const paragraphs = Array.isArray(parsed.paragraphs) ? parsed.paragraphs.map(p => String(p)) : [];
    return finishPost(headline, paragraphs, sourceTitle);
  };
  let post = await once();
  let check = fbRewriteWhy(post, sourceTitle);
  if (check.reasons.length) {
    const again = await once(`\n\nYour previous draft missed the spec (${check.reasons.join('; ')}). Headline was: ${post.headline}\nRewrite the whole post as a compact story, not a news summary. Line 1 needs 1 or 2 ALL-CAPS emphasis words.`, 0.7);
    post = betterFbPost(again, post, sourceTitle);
    check = fbRewriteWhy(post, sourceTitle);
    if (check.reasons.length) {
      const last = await once(`\n\nThe last draft still missed the spec (${check.reasons.join('; ')}). Headline was: ${post.headline}\nRewrite again. Match the example rhythm: hook headline with ALL-CAPS emphasis, scene or stake opening, short turning points, late payoff, one kicker line.`, 0.65);
      post = betterFbPost(last, post, sourceTitle);
      check = fbRewriteWhy(post, sourceTitle);
    }
  }
  if (check.reasons.some(r => /headline|ALL-CAPS|dry news|copied source/.test(r))) {
    const headed = await rewriteFacebookHeadline(post, sourceTitle);
    post = betterFbPost(headed, post, sourceTitle);
  }
  if (!post.headline || post.words < 40) throw new Error('The write-up came back empty. Try Regenerate.');
  return post;
}
