// AI writing via any OpenAI-compatible Chat Completions API (xAI by default).
import { cfg, has } from './env.js';
import { STYLE_FINDINGS, SHORT_EXAMPLES, LONG_EXAMPLES, RULES_SHORT, RULES_LONG, CENSOR } from './style.js';
import { finishPost } from './fbstyle.js';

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
const FB_SYSTEM = `You write long Facebook posts for the American Patriot News page.
Voice: a storyteller talking to a friend. Informative, animated, conversational, never a wire-service lead, never corporate, never AI-sounding.
You only use facts from the material. You never invent names, ages, numbers, quotes, or outcomes.
Reply with JSON only.`;

const FB_EXAMPLES = `EXAMPLE (match the rhythm and paragraph size, never the facts):
Amazon is planning to leave Zohran Mamdani ran NYC and could cause 5,000 people to LOSE their jobs!

The New York City Council just voted 41 to 8 to pass the Delivery Protection Act, and Mayor Zohran Mamdani has promised to sign it.

The bill targets how Amazon gets packages to doors across the city. Companies running last mile delivery sites would need a city license, and Amazon could no longer control the contractor firms that drive its branded vans the way it does now.

Under the revised plan, Amazon has four choices. It can hire drivers directly, use established carriers, rely on gig workers through its Flex program, or keep its partners only if they truly run on their own, with no Amazon say over routes, hiring, firing, or discipline.

CEO Andy Jassy warned the rules would also bar Amazon from having a say in driver pay or from putting its technology in the vans, while a city agency could suspend operations over rules he called "so vague."

Then came the threat New Yorkers were waiting on. Jassy said Amazon will "almost surely" move its delivery operations out of the city if the bill becomes law, and Amazon said it "won't make economic, practical, or safety sense to serve New York City from inside the city any longer."

Amazon says 5,000 workers could lose their jobs and more than 40 small businesses could be hurt, with a possible fee of up to about $5 per order.

EXAMPLE:
Agriculture Secretary Brooke Rollins was BLOCKED from sending Christian holiday emails and vows to fight it all the way to the Supreme Court!

Agriculture Secretary Brooke Rollins sent messages to USDA staff for Christmas and Easter, calling Jesus Christ "our Savior" and "our risen Lord."

That sparked a lawsuit in May from the National Federation of Federal Employees and several multifaith and nonreligious employees, who accused her of promoting Christianity to workers under her.

In November, U.S. District Judge Trina Thompson sided with them, issuing a preliminary injunction that bars Rollins from using her official email to send religious messages. Thompson said the emails likely violated the First Amendment's Establishment Clause, and last week she refused to pause her order during the appeal.

Rollins says she forced nothing on anyone.

"I'm not forcing anyone to go to church with me. I'm not forcing people to bring their Bibles to work. Like, this is just me thanking God, thanking USDA, thanking America for all of our blessings," Rollins said.

Speaking Tuesday on "The Riley Gaines Show," she pointed to presidents from George Washington to Abraham Lincoln to Barack Obama who invoked God in official remarks.

Now she is not backing down.

"We're on our way for a stay and up to the Supreme Court, and we'll see what happens. But I'm very proud. I would do it again, and we'll continue to," Rollins told Gaines.

She called the fight an honor and said no one was being coerced.`;

function fbMaterial(item, art) {
  const lines = [];
  if (item.kind === 'x') lines.push('This source is an X post. The post text below is the full post. Retell it. Do not paste it.');
  else lines.push('This source is a news article. Retell it in your own words. Do not paste it.');
  if (item.src) lines.push('Account or outlet (do not name the outlet or the author in the post): ' + item.src);
  if (item.dateText) lines.push('When it was posted: ' + item.dateText);
  lines.push('Source title or post text:\n' + (item.title || ''));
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

export async function generateFacebookPost(item, art) {
  const sourceTitle = [item.title, art?.tweet].filter(Boolean).join('\n');
  const rules = `Write ONE Facebook post as JSON: {"headline":"...","paragraphs":["..."]}
Rules:
- Total length 150 to 300 words, aim 175 to 245, counting the headline.
- 8 to 12 short paragraphs after the headline. Each paragraph is 1 or 2 sentences. No walls of text.
- This is a STORY, not a news article. Open the body on a scene, a person with something at stake, or an expectation you are about to flip. Do not open with an inverted-pyramid news lead ("Officials announced", "According to reports").
- Tell it in time order. Short turning points. Land the payoff between 60 and 90 percent of the way through. The last paragraph is one sharp kicker line.
- headline: original hook, related to the story, never a copy of the source headline. Sentence case (capitalize the first word, proper names, and acronyms only). Use 1 or 2 ALL-CAPS emphasis words where they punch (LOSE, BLOCKED, DANGER). Never capitalize every word.
- Direct quotes must be word for word. Paraphrase everything else.
- Never use an em dash or an en dash. Use periods, commas, or parentheses.
- No hashtags. No emojis. No outlet credit. No author credit. No "according to" a website. No URLs.
- Censor profanity and these sensitive words with an asterisk: fuck -> f*ck, shit -> sh*t, suicide -> su*cide, bitch -> b*tch. Keep the rest of the word and the original capitalization.
- Use numerals for numbers. Do not invent a fact that is not in the material.

${FB_EXAMPLES}`;
  const ask = rules + '\n\nMATERIAL:\n' + fbMaterial(item, art) + '\n\nReturn JSON only.';
  const once = async extra => {
    const raw = await chat([
      { role: 'system', content: FB_SYSTEM },
      { role: 'user', content: ask + (extra || '') },
    ], { json: true, temperature: 0.7, max_tokens: 1800 });
    const parsed = parseJson(raw) || plainFb(raw);
    const headline = String(parsed.headline || parsed.hook || '').slice(0, 400);
    const paragraphs = Array.isArray(parsed.paragraphs) ? parsed.paragraphs.map(p => String(p)) : [];
    return finishPost(headline, paragraphs, sourceTitle);
  };
  let post = await once();
  const cmp = sourceTitle.split(/\s+/).length > 24 ? sourceTitle.split(/\s+/).slice(0, 16).join(' ') : sourceTitle.split('\n')[0];
  const overlap = headlineOverlap(post.headline, cmp);
  if (post.words < 150 || post.words > 300 || overlap >= 6 || post.paragraphs.length < 8) {
    const why = [
      post.words < 150 ? `Too short (${post.words} words). Add the missing turns until you are between 175 and 245 words.` : '',
      post.words > 300 ? `Too long (${post.words} words). Cut to between 175 and 245 words.` : '',
      overlap >= 6 ? 'The headline still copies the source. Write a new hook.' : '',
      post.paragraphs.length < 8 ? 'Use 8 to 12 short paragraphs.' : '',
    ].filter(Boolean).join(' ');
    const again = await once(`\n\nYour previous draft missed the spec (${why}). Headline was: ${post.headline}\nRewrite the whole post.`);
    if (again.words >= 120 && again.headline) post = again;
  }
  if (!post.headline || post.words < 40) throw new Error('The write-up came back empty. Try Regenerate.');
  return post;
}

function plainFb(raw) {
  const lines = String(raw || '').split(/\n+/).map(s => s.replace(/^["\s]+|["\s]+$/g, '').trim()).filter(Boolean);
  return { headline: lines[0] || '', paragraphs: lines.slice(1) };
}
