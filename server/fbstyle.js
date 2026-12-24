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

// Asterisk one letter, keeping the original character's neighbors and the rest of the match.
function starAt(word, idx) {
  if (idx < 0 || idx >= word.length) return word;
  return word.slice(0, idx) + '*' + word.slice(idx + 1);
}

function starNeedle(word, needle, offset) {
  const i = word.toLowerCase().indexOf(needle);
  return i < 0 ? word : starAt(word, i + offset);
}

// Whole-word / stem rules. Longer or more specific patterns run first.
// Lookalikes such as scrape, grape, therapist, class, Sussex, sexton stay untouched.
const CENSOR_RULES = [
  [/\b\w*fuck\w*/gi, m => starNeedle(m, 'fuck', 1)],
  [/\b\w*shit\w*/gi, m => starNeedle(m, 'shit', 2)],
  [/\bsuicid\w*/gi, m => starAt(m, 2)],
  [/\bbitch\w*/gi, m => starAt(m, 1)],
  [/\bsexual\w*/gi, m => starAt(m, 1)],
  [/\bsext(?:ing|ed|s)?\b/gi, m => starAt(m, 1)],
  [/\bsexy\b/gi, m => starAt(m, 1)],
  [/\bsexes\b/gi, m => starAt(m, 1)],
  [/\bsex\b/gi, m => starAt(m, 1)],
  [/\brapist\w*/gi, m => starAt(m, 1)],
  [/\brap(?:e|ed|es|ing)\b/gi, m => starAt(m, 1)],
  [/\bporn\w*/gi, m => starAt(m, 1)],
  [/\bassholes?\b/gi, m => starAt(m, 1)],
  [/\bdick(?:s|heads?)?\b/gi, m => starAt(m, 1)],
  [/\bpuss(?:y|ies)\b/gi, m => starAt(m, 1)],
  [/\bcunts?\b/gi, m => starAt(m, 1)],
  [/\bwhor(?:e|es|ed|ing)\b/gi, m => starAt(m, 2)],
  [/\bslut\w*/gi, m => starAt(m, 2)],
  [/\bprostitut\w*/gi, m => starAt(m, 2)],
  [/\bpaedophil\w*/gi, m => starAt(m, 4)],
  [/\bpedophil\w*/gi, m => starAt(m, 3)],
  [/\bmolest\w*/gi, m => starAt(m, 3)],
  [/\bbastards?\b/gi, m => starAt(m, 1)],
  [/\bgoddamn(?:ed|it)?\b/gi, m => starAt(m, 4)],
  [/\bpiss(?:es|ed|ing)?\b/gi, m => starAt(m, 1)],
  [/\bcocks?\b/gi, m => starAt(m, 1)],
  [/\btits\b/gi, m => starAt(m, 1)],
  [/\btitt(?:y|ies)\b/gi, m => starAt(m, 1)],
  [/\bfaggots?\b/gi, m => starAt(m, 1)],
  [/\bniggers?\b/gi, m => starAt(m, 1)],
  [/\bniggas?\b/gi, m => starAt(m, 1)],
  [/\bretard(?:ed|s)?\b/gi, m => starAt(m, 3)],
  [/\bincest\w*/gi, m => starAt(m, 3)],
  [/\borgasm\w*/gi, m => starAt(m, 3)],
  [/\bmasturbat\w*/gi, m => starAt(m, 4)],
  [/\bpenis(?:es)?\b/gi, m => starAt(m, 1)],
  [/\bvagina\w*/gi, m => starAt(m, 3)],
  [/\bblowjobs?\b/gi, m => starAt(m, 2)],
  [/\bsemen\b/gi, m => starAt(m, 1)],
  [/\bhorny\b/gi, m => starAt(m, 1)],
  [/\bsodom(?:y|ize|ized|izing|ite|ites)?\b/gi, m => starAt(m, 1)],
  [/\bintercourse\b/gi, m => starAt(m, 5)],
];

// Asterisk style, capitalization preserved. Applied inside quotes too.
export function censorText(s) {
  let t = String(s || '');
  for (const [re, star] of CENSOR_RULES) t = t.replace(re, star);
  return t;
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

const ABBR = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mr|Mrs|Ms|Dr|Gov|Sen|Rep|St|Mt|Jr|Sr|vs|etc|U\.S|D\.C|a\.m|p\.m)\./gi;

function sentences(p) {
  const raw = String(p || '');
  const masked = raw.replace(ABBR, m => m.replace(/\./g, '\u0000'));
  const parts = masked.split(/(?<=[.!?])\s+(?=[A-Z0-9“"])/).map(x => x.replace(/\u0000/g, '.').trim()).filter(Boolean);
  return parts.length ? parts : [raw];
}

function heavyParagraph(p) {
  return sentences(p).length >= 3 || countWords(p) > 48;
}

function isStoryBeat(p) {
  return countWords(p) <= 12 && sentences(p).length === 1;
}

export function parseFacebookDraft(raw) {
  let t = String(raw || '').trim();
  t = t.replace(/^```(?:json|text|markdown)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (/"headline"\s*:/.test(t) && /"paragraphs"\s*:/.test(t)) {
    const blob = (t.match(/\{[\s\S]*\}/) || [])[0] || t;
    try {
      const j = JSON.parse(blob);
      const paragraphs = Array.isArray(j.paragraphs) ? j.paragraphs.map(p => String(p).trim()).filter(Boolean) : [];
      const headline = String(j.headline || j.hook || '').trim();
      if (headline || paragraphs.length) return { headline, paragraphs };
    } catch { /* fall through to plain text */ }
  }
  t = t.replace(/^(headline|hook)\s*:\s*/i, '');
  const blocks = t.split(/\n\s*\n/).map(s => s.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  if (blocks.length >= 2) return { headline: blocks[0], paragraphs: blocks.slice(1) };
  const lines = t.split(/\n+/).map(s => s.replace(/^["'\s]+|["'\s]+$/g, '').trim()).filter(Boolean);
  return { headline: lines[0] || '', paragraphs: lines.slice(1) };
}

export function shapeParagraphs(list) {
  let ps = (Array.isArray(list) ? list : String(list || '').split(/\n+/))
    .map(p => stripBanned(String(p).replace(/\s+/g, ' ')))
    .filter(p => p && !/^(source|via|credit|posted by)\b/i.test(p));
  let guard = 0;
  while (ps.length < 12 && guard++ < 24) {
    let idx = -1, best = 1;
    ps.forEach((p, i) => {
      const n = sentences(p).length;
      const prefer = heavyParagraph(p) || ps.length < 8;
      if (prefer && n > best) { best = n; idx = i; }
    });
    if (idx < 0) break;
    const parts = sentences(ps[idx]);
    if (ps.length - 1 + parts.length > 12) break;
    ps.splice(idx, 1, ...parts);
  }
  while (ps.length < 8 && guard++ < 36) {
    let idx = -1, best = 1;
    ps.forEach((p, i) => { const n = sentences(p).length; if (n > best) { best = n; idx = i; } });
    if (idx < 0) break;
    const parts = sentences(ps[idx]);
    ps.splice(idx, 1, ...parts);
  }
  while (ps.length > 12) {
    let bi = 0, bl = Infinity;
    for (let i = 0; i < ps.length - 1; i++) {
      const beatPenalty = (isStoryBeat(ps[i]) || isStoryBeat(ps[i + 1])) ? 10000 : 0;
      const l = ps[i].length + ps[i + 1].length + beatPenalty;
      if (l < bl) { bl = l; bi = i; }
    }
    ps.splice(bi, 2, (ps[bi] + ' ' + ps[bi + 1]).replace(/\s+/g, ' ').trim());
  }
  return ps;
}

export function opensAsNewsLead(paragraph) {
  const t = String(paragraph || '').trim();
  if (!t) return false;
  if (/^On (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(t)) return true;
  if (/^On (Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d/i.test(t)) return true;
  if (/^(Officials|Authorities|Police|Investigators|Prosecutors) (announced|said|says|confirmed|reported)\b/i.test(t)) return true;
  if (/^According to\b/i.test(t)) return true;
  if (/^The .{0,80}\b(voted|announced|said|passed|approved)\b/i.test(t)) return true;
  return false;
}

export function headlineIsTeaser(headline) {
  return /^(HOLD ON|ARE YOU SERIOUS|WAIT FOR IT|YOU WON'?T BELIEVE)\b/i.test(String(headline || '').replace(/[!?]+$/g, '').trim());
}

export function fbNeedsRewrite(post, sourceTitle = '') {
  const reasons = [];
  const words = post?.words || 0;
  const paras = post?.paragraphs || [];
  if (!post?.headline) reasons.push('missing headline');
  if (words < 150) reasons.push(`too short (${words} words)`);
  if (words > 300) reasons.push(`too long (${words} words)`);
  if (paras.length < 8 || paras.length > 12) reasons.push(`paragraph count ${paras.length}`);
  if (opensAsNewsLead(paras[0])) reasons.push('news lead opening');
  if (headlineIsTeaser(post?.headline)) reasons.push('teaser headline');
  if (/[—–]/.test(post?.full || '')) reasons.push('dashes');
  if (/(^|\s)#\w|https?:\/\//.test(post?.full || '')) reasons.push('hashtag or url');
  if (sourceTitle && post?.headline && post.headline.toLowerCase() === String(sourceTitle).split('\n')[0].trim().toLowerCase()) {
    reasons.push('copied source headline');
  }
  return reasons;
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
  eq(censorText('sexual sexually sexuality sexes sex'), 's*xual s*xually s*xuality s*xes s*x', 'sex family');
  eq(censorText('Sexual SEXUAL sexual Rape RAPE rape'), 'S*xual S*XUAL s*xual R*pe R*PE r*pe', 'censor casing');
  eq(censorText('raped raping rapist rapists'), 'r*ped r*ping r*pist r*pists', 'rape family');
  eq(censorText('fucked fucker motherfucker bullshit'), 'f*cked f*cker motherf*cker bullsh*t', 'fuck shit compounds');
  eq(censorText('bitching bitchy porno pornography pornographic suicidal'), 'b*tching b*tchy p*rno p*rnography p*rnographic su*cidal', 'more families');
  eq(censorText('asshole dick pussy cunt whore slut prostitute prostitution pedophile molest molested molestation'), 'a*shole d*ck p*ssy c*nt wh*re sl*t pr*stitute pr*stitution ped*phile mol*st mol*sted mol*station', 'listed sensitive');
  eq(censorText('He said, "That sexual rape was bullshit."'), 'He said, "That s*xual r*pe was bullsh*t."', 'censor inside quotes');
  eq(censorText('scrape grape drape trapeze therapist assault class Sussex Essex sexton sextant'), 'scrape grape drape trapeze therapist assault class Sussex Essex sexton sextant', 'innocent lookalikes');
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

  const story = finishPost(
    'Zohran Mamdani promised a cheaper New York, and the federal numbers just BLEW UP that pitch',
    [
      'Zohran Mamdani won City Hall on one big promise: he was going to make New York City affordable again. Working families expected some relief.',
      'Then the federal numbers came out.',
      'Bureau of Labor Statistics figures from December 2025 through November 2026 show prices in the New York metro area rose 4.5 percent, compared to 3.7 percent nationwide. That is 21 percent faster than the rest of the country since he took office.',
      'And the deeper you look, the worse it gets.',
      'Core inflation, which leaves out food and energy, ran 4 percent locally against 2.9 percent nationwide. That is 38 percent faster than the U.S. average.',
      'Transportation surged 13.4 percent compared to 7 percent nationally. Shelter climbed 3.8 percent against 3.3 percent, and food rose 3.6 percent against 2.8 percent. Local prices had already been outpacing the nation for years before Mamdani arrived, yet the squeeze keeps rolling on.',
      "So what is the mayor's fix?",
      'On Dec. 8, he pushed a tax hike on millionaires and billionaires to raise more than $8 billion a year for free child care, free buses, and affordable housing. "It\'s time to tax the rich, cut the costs of working New Yorkers," he said.',
      "That plan still needs Gov. Kathy Hochul's sign-off, and the report covering his full first year drops Jan. 13.",
      'Until then, New Yorkers are still paying more for the cheaper city they were promised.',
    ],
    'NYC inflation outpaces nation under Mamdani'
  );
  if (story.paragraphs.length < 8 || story.paragraphs.length > 12) fails.push('story paras ' + story.paragraphs.length);
  if (story.words < 150 || story.words > 300) fails.push('story words ' + story.words);
  if (opensAsNewsLead(story.paragraphs[0])) fails.push('story opening flagged as news lead');
  if (fbNeedsRewrite(story, 'NYC inflation outpaces nation under Mamdani').length) fails.push('story rewrite: ' + fbNeedsRewrite(story).join(', '));
  if (!story.paragraphs.some(p => /On Dec\. 8/.test(p))) fails.push('abbr split Dec. 8');
  if (!story.paragraphs.some(p => /Gov\. Kathy Hochul/.test(p))) fails.push('abbr split Gov.');
  if (!story.full.includes('BLEW')) fails.push('story caps');
  if (opensAsNewsLead('The New York City Council just voted 41 to 8 to pass the Delivery Protection Act.')) { /* expected */ }
  else fails.push('news lead council vote');
  if (!opensAsNewsLead('Officials announced a new tax plan on Friday.')) fails.push('news lead officials');
  if (!opensAsNewsLead('On Friday, the mayor signed the bill.')) fails.push('news lead friday');
  if (opensAsNewsLead('Zohran Mamdani won City Hall on one big promise: he was going to make New York City affordable again.')) fails.push('story beat flagged');
  if (!headlineIsTeaser('HOLD ON!')) fails.push('teaser hold on');
  if (headlineIsTeaser(story.headline)) fails.push('story headline flagged as teaser');

  const beats = [
    'Every December, Americans brace for holiday bills while Washington keeps swiping the national credit card.',
    'For more than a decade, Kentucky Senator Rand Paul has used his annual "Festivus" report to put those receipts out in the open.',
    'On Wednesday, he dropped the 12th edition, and the headline number is staggering.',
    'Out of more than $7 trillion the federal government spent this year, Paul flagged over $2 trillion in waste.',
    'A huge share of that tab comes from interest on the national debt and improper payments.',
    'Then you get to the individual line items, and it feels like a bad joke.',
    'Taxpayers spent $237,595 on a Health and Human Services study looking at the brain chemistry of wine moms.',
    'Another $952,155 went toward studying the mood effects of cocaine and nicotine on monkeys.',
    'The State Department sent $344,138 to an NFL program promoting youth flag football overseas.',
    'Paul summed it up cleanly with a line about airing grievances.',
    'When Washington burns through $7 trillion in a single year, taxpayers are running out of patience.',
    'Then the lawsuit hit.',
    'Look closer at who was actually pulled off the streets.',
  ];
  const shapedBeats = shapeParagraphs(beats);
  if (shapedBeats.length > 12) fails.push('shape still over 12: ' + shapedBeats.length);
  if (!shapedBeats.includes('Then the lawsuit hit.')) fails.push('shape mashed Then the lawsuit hit.');
  if (!shapedBeats.includes('Look closer at who was actually pulled off the streets.')) fails.push('shape mashed look closer beat');

  const plain = parseFacebookDraft(`Rand Paul's new Festivus report just exposed $2 TRILLION in taxpayer waste, and the receipts are wild

Every December, Americans brace for holiday bills while Washington keeps swiping the national credit card.

Then the lawsuit hit.`);
  if (plain.headline !== "Rand Paul's new Festivus report just exposed $2 TRILLION in taxpayer waste, and the receipts are wild") fails.push('plain headline parse');
  if (plain.paragraphs.length !== 2 || plain.paragraphs[1] !== 'Then the lawsuit hit.') fails.push('plain paragraph parse: ' + JSON.stringify(plain.paragraphs));
  const fromJson = parseFacebookDraft('{"headline":"A judge just FROZE the plan","paragraphs":["The deadline was already on the calendar.","Then the lawsuit hit."]}');
  if (fromJson.headline !== 'A judge just FROZE the plan' || fromJson.paragraphs[1] !== 'Then the lawsuit hit.') fails.push('json fallback parse');

  if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
  console.log('fbstyle ok', story.words, 'words', story.paragraphs.length, 'paragraphs');
}
