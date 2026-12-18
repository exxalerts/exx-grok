// Pure text rules for American Patriot News Facebook write-ups.
// No network, no model calls. Generation and hand edits both pass through here.

const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/gu;
const HASHTAG = /(^|\s)#[\p{L}\d_]+/gu;
const URLS = /https?:\/\/\S+/g;
const OUTLET = String.raw`Fox News|CNN|MSNBC|The New York Post|New York Post|NY Post|Associated Press|Reuters|Axios|NBC News|ABC News|CBS News|The Hill|NPR|USA Today|Newsweek|The Blaze|Washington Post|The New York Times|New York Times|Wall Street Journal|The Daily Wire|Daily Wire`;
const OUTLET_RE = new RegExp(`\\b(?:according to|reported by|per|via|source:)\\s+(?:the\\s+)?(?:${OUTLET})\\b[,:]?`, 'gi');
const OUTLET_NAME = new RegExp(`\\b(?:${OUTLET})\\b(?:\\s+(?:reported|reports|says|said))?`, 'g');

export function countWords(s) {
  const t = String(s || '').trim();
  return t ? t.split(/\s+/).filter(Boolean).length : 0;
}

// Asterisk style, capitalization preserved. Lookalikes (class, shift, pass) are left alone.
export function censorText(s) {
  return String(s || '')
    .replace(/\bfuck/gi, m => m[0] + '*' + m.slice(2))
    .replace(/\bshit/gi, m => m.slice(0, 2) + '*' + m.slice(3))
    .replace(/\bsuicides?\b/gi, m => m.slice(0, 2) + '*' + m.slice(3))
    .replace(/\bbitch/gi, m => m[0] + '*' + m.slice(2));
}

export function stripBanned(s) {
  let t = censorText(s).replace(EMOJI, '').replace(/[—–]/g, ', ').replace(HASHTAG, '$1').replace(URLS, '');
  t = t.replace(OUTLET_RE, '').replace(OUTLET_NAME, '');
  return t.replace(/[ \t]{2,}/g, ' ').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s+\./g, '.').trim();
}

// Hand-typed captions: censor and drop banned marks, but do not recase or rebreak paragraphs.
export function cleanUserText(s) {
  return String(s || '')
    .split('\n')
    .map(line => stripBanned(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const NAME_RE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\b/g;
export function sentenceStyleHeadline(raw, sourceTitle = '') {
  let s = stripBanned(raw).replace(/\s+/g, ' ').trim().replace(/^["“]+|["”]+$/g, '');
  const words = s.split(' ').filter(Boolean);
  if (!words.length) return '';
  const names = new Set();
  for (const m of String(sourceTitle || '').matchAll(NAME_RE)) for (const p of m[0].split(' ')) names.add(p);
  const titled = words.filter(w => /^["'“”]*[A-Z][a-z]/.test(w)).length;
  const titleCase = words.length >= 4 && titled >= Math.max(4, Math.ceil(words.length * 0.65));
  if (!titleCase) return words.join(' ');
  return words.map((w, i) => {
    const lead = (w.match(/^["'“”]+/) || [''])[0];
    const trail = (w.match(/["'“”.,!?:;]+$/) || [''])[0];
    const core = w.slice(lead.length, w.length - (trail.length || 0) || undefined);
    if (i === 0) return lead + core.charAt(0).toUpperCase() + core.slice(1) + trail;
    if (core.length >= 2 && core === core.toUpperCase() && /[A-Z]/.test(core)) return w;
    if (names.has(core)) return w;
    if (/^[A-Z][a-z'’]+$/.test(core)) return lead + core.toLowerCase() + trail;
    return w;
  }).join(' ');
}

function sentences(p) {
  const parts = p.split(/(?<=[.!?])\s+(?=[A-Z0-9“"])/).map(x => x.trim()).filter(Boolean);
  return parts.length ? parts : [p];
}

export function shapeParagraphs(list) {
  let ps = (Array.isArray(list) ? list : String(list || '').split(/\n+/))
    .map(p => stripBanned(String(p).replace(/\s+/g, ' ')))
    .filter(p => p && !/^(source|via|credit|posted by)\b/i.test(p));
  let guard = 0;
  while (ps.length < 8 && guard++ < 24) {
    let idx = -1, best = 1;
    ps.forEach((p, i) => { const n = sentences(p).length; if (n > best) { best = n; idx = i; } });
    if (idx < 0) break;
    const parts = sentences(ps[idx]);
    ps.splice(idx, 1, ...parts);
  }
  while (ps.length > 12) {
    let bi = 0, bl = Infinity;
    for (let i = 0; i < ps.length - 1; i++) {
      const l = ps[i].length + ps[i + 1].length;
      if (l < bl) { bl = l; bi = i; }
    }
    ps.splice(bi, 2, (ps[bi] + ' ' + ps[bi + 1]).replace(/\s+/g, ' ').trim());
  }
  return ps;
}

export function finishPost(headline, paragraphs, sourceTitle = '') {
  const h = sentenceStyleHeadline(headline, sourceTitle);
  let ps = shapeParagraphs(paragraphs);
  if (ps[0] && h && ps[0].toLowerCase() === h.toLowerCase()) ps = ps.slice(1);
  const body = ps.join('\n\n');
  const full = [h, body].filter(Boolean).join('\n\n');
  return { headline: h, body, paragraphs: ps, full, words: countWords(full) };
}

export function rangeLabel(n) {
  if (!n) return '';
  if (n < 150) return 'Under target';
  if (n > 300) return 'Over target';
  return 'In range';
}

if (process.argv.includes('--check')) {
  const fails = [];
  const eq = (a, b, m) => { if (a !== b) fails.push(m + ': ' + JSON.stringify(a)); };
  eq(censorText('Fuck this shit and suicide, bitch'), 'F*ck this sh*t and su*cide, b*tch', 'censor');
  eq(censorText('fucking shitty suicides bitches'), 'f*cking sh*tty su*cides b*tches', 'censor suffixes');
  eq(censorText('The class passed a shift.'), 'The class passed a shift.', 'lookalikes');
  if (stripBanned('A win — then a loss – today').includes('—') || stripBanned('A win — then a loss – today').includes('–')) fails.push('emdash');
  if (/#News|https?:/.test(stripBanned('Hello #News https://x.com/a'))) fails.push('hash url');
  const titled = sentenceStyleHeadline('Amazon Is Leaving NYC Because Of Zohran Mamdani', 'Zohran Mamdani');
  if (titled !== 'Amazon is leaving NYC because of Zohran Mamdani') fails.push('title case: ' + titled);
  const kept = sentenceStyleHeadline('Amazon is planning to LEAVE NYC', '');
  if (!kept.includes('LEAVE')) fails.push('caps: ' + kept);
  const post = finishPost(
    'House Votes To Overrule Trump On The Epstein Files',
    ['President Trump had just said no. With one veto, he tried to stop the bill. On Capitol Hill, that is usually where a bill dies. This one did not just clear it. It blew past it. Lawmakers from both parties lined up. Then the vote came in, 415 to 5. That margin tells the story. The override now puts the pressure on what happens next. Five votes against, hundreds for.'],
    'House votes to override Trump'
  );
  if (post.paragraphs.length < 8 || post.paragraphs.length > 12) fails.push('paras ' + post.paragraphs.length);
  if (/[—–]/.test(post.full)) fails.push('post emdash');
  if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
  console.log('fbstyle ok', post.words, 'words', post.paragraphs.length, 'paragraphs');
}
