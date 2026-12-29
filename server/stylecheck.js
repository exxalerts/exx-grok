// Offline checks for @EXXAlerts prompt assembly and post-processing. No network, no API keys.
import { STYLE_FINDINGS, SHORT_EXAMPLES, LONG_EXAMPLES, RULES_SHORT, RULES_LONG, CENSOR } from './style.js';
import { cleanPost, polish, headlineOverlap, headlineNeedsWork, factsSurvive, assemblePostPrompt, assembleFacebookPrompt, FB_SYSTEM, FB_EXAMPLES, FB_RULES } from './ai.js';
import { finishPost, opensAsNewsLead, fbNeedsRewrite, censorText, parseFacebookDraft, shapeParagraphs, headlineHasEmphasis, headlineIsDryNews } from './fbstyle.js';

const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
const eq = (a, b, msg) => { if (a !== b) fails.push(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

ok(RULES_SHORT.includes('110-150'), 'short rules target 110-150');
ok(RULES_SHORT.includes('ALERT:'), 'short rules mention ALERT');
ok(RULES_SHORT.includes('NEW:'), 'short rules mention NEW');
ok(RULES_SHORT.includes('BREAKING:'), 'short rules mention BREAKING');
ok(RULES_SHORT.includes('UPDATE:'), 'short rules mention UPDATE');
ok(RULES_LONG.includes('450-750'), 'long rules target 450-750');
ok(RULES_LONG.includes('15-22'), 'long rules target 15-22 word headlines');
ok(RULES_LONG.includes('allegedly'), 'long rules keep allegedly');
ok(RULES_LONG.includes('s*x'), 'long rules mention asterisks');
ok(STYLE_FINDINGS.includes('656-character median'), 'findings mention real median length');
ok(SHORT_EXAMPLES.length >= 8 && LONG_EXAMPLES.length >= 8, 'few-shot examples present');
ok(CENSOR.some(([re]) => String(re).includes('sexual')), 'censor list includes sexual');

const item = {
  src: 'Local 10',
  title: 'Florida man sentenced after storage unit auction uncovers videos',
  summary: 'Frederick Hildenbrand, 55, was sentenced in Florida.',
  kind: 'local',
};
const art = {
  description: 'A Florida man was sentenced.',
  paragraphs: ['Frederick Hildenbrand, 55, was sentenced to 310 years in federal prison after investigators found videos in a storage unit.'],
};
const longPrompt = assemblePostPrompt(item, 'long', art, { instructions: 'Keep the sentence figure.' });
const shortPrompt = assemblePostPrompt(item, 'short', art);
ok(longPrompt.includes(RULES_LONG), 'long prompt includes RULES_LONG');
ok(longPrompt.includes('MATERIAL:'), 'long prompt includes MATERIAL');
ok(longPrompt.includes('Frederick Hildenbrand, 55'), 'long prompt includes article facts');
ok(longPrompt.includes('Keep the sentence figure.'), 'long prompt includes editor instructions');
ok(longPrompt.includes('450-750'), 'long prompt asks for tighter length');
ok(longPrompt.includes('Write ONE long post'), 'long prompt asks for one post');
ok(shortPrompt.includes(RULES_SHORT), 'short prompt includes RULES_SHORT');
ok(shortPrompt.includes('Write ONE short post'), 'short prompt asks for one short post');
ok(!shortPrompt.includes('Frederick Hildenbrand was found guilty of producing'), 'short prompt does not paste a long example body as the story');

const messy = `long post: "Florida man sentenced to 310 years after sexual videos were found. #News https://example.com 🚨"`;
const cleaned = cleanPost(messy, 'short');
ok(cleaned.startsWith('ALERT:'), 'cleanPost adds ALERT opener');
ok(!/#News|https?:|🚨/.test(cleaned), 'cleanPost strips hashtags, links, and emoji');
ok(cleaned.includes('s*xual'), 'cleanPost asterisks sexual');
ok(!/sexual/i.test(cleaned), 'cleanPost does not leave sexual uncensored');
ok(cleaned.includes('310'), 'cleanPost keeps the sentence figure');

const numbered = polish('ALERT: Man arrested with two kids and five men in Florida.', 'short');
ok(numbered.includes('2 kids') && numbered.includes('5 men'), 'polish converts spelled numbers to numerals');

const bac = polish('ALERT: Driver faces charges after crash.\n\nHe blew a .20 BAC.', 'long');
ok(bac.includes('.20 BAC') && !bac.includes('a.20'), 'polish keeps a leading-decimal figure such as .20 BAC');

const dated = polish('ALERT: Man arrested.\n\nHe was charged on March 12, 2024 at 4:15 p.m.', 'long');
ok(!/March 12/.test(dated) && !/4:15/.test(dated), 'polish vague-dates and strips clock times');
ok(/March/.test(dated), 'polish keeps the month');

const cityHead = polish('ALERT: Man arrested in Beverly Hills, California after a chase.\n\nJohn Smith, 41, was booked.', 'long');
ok(/in California/.test(cityHead.split('\n')[0]) && !/Beverly Hills/.test(cityHead.split('\n')[0]), 'polish drops city from headline');

const split = polish('ALERT: Florida man gets 310 years.\n\nFrederick Hildenbrand, 55, was found guilty. He was sentenced in federal court.', 'long');
ok(split.split('\n\n').length >= 3, 'polish splits multi-sentence body paragraphs');

const bang = polish('ALERT: Judge refuses to dismiss the charge!\n\nThe case continues.', 'long');
ok(!bang.includes('!'), 'polish strips exclamation marks outside quotes');

const quotedBang = polish('ALERT: Firefighter gifts a kid a bike.\n\n"This is what community service is all about!"', 'long');
ok(quotedBang.includes('!'), 'polish leaves exclamation marks inside quotes');

const filler = polish('ALERT: Mother charged after crash.\n\nIt is worth noting that Jane Doe, 32, was arrested.', 'long');
ok(!/worth noting/i.test(filler) && filler.includes('Jane Doe, 32'), 'polish drops throat-clearing and keeps the name');

const longOutlet = cleanPost(`ALERT: Florida man gets 310 years in prison.\n\nFrederick Hildenbrand, 55, was sentenced.\n\n— Daily Mail.`, 'long');
ok(!/Daily Mail/.test(longOutlet), 'long posts drop a trailing outlet tag');

const shortOutlet = cleanPost('ALERT: Plane makes unplanned diversion in Alaska. — Daily Mail.', 'short');
ok(/Daily Mail/.test(shortOutlet), 'short posts can keep an outlet credit');

ok(headlineOverlap('ALERT: Florida man sentenced after storage unit auction uncovers videos', item.title) >= 5, 'headlineOverlap catches copied source wording');
ok(headlineNeedsWork('ALERT: Police announced a Florida arrest today.', item.title), 'bland inverted-pyramid headlines need work');
ok(headlineNeedsWork('Man arrested after chase in Florida.', ''), 'missing opener needs work');
ok(!headlineNeedsWork('ALERT: Florida man who dubbed himself an elite-ranked pedophile received over 300 years in prison.', 'Unrelated source headline about weather'), 'role-led hook passes headline check');

const before = `ALERT: Florida man received over 300 years in prison.\n\nFrederick Hildenbrand, 55, was found guilty of producing videos of child s*xual abuse.\n\nThe Department of Justice said, "One of his computers contained two versions of a poem."\n\nHildenbrand was sentenced to 310 years in federal prison.`;
const tighter = `ALERT: Florida man received over 300 years in prison.\n\nFrederick Hildenbrand, 55, was found guilty of producing videos of child s*xual abuse.\n\nThe Department of Justice said, "One of his computers contained two versions of a poem."\n\nHildenbrand was sentenced to 310 years in federal prison.`;
ok(factsSurvive(before, tighter, 'long'), 'factsSurvive accepts an unchanged draft');
ok(!factsSurvive(before, before.replace('310', 'many'), 'long'), 'factsSurvive rejects a dropped sentence figure');
ok(!factsSurvive(before, before.replace('Hildenbrand, 55', 'Hildenbrand'), 'long'), 'factsSurvive rejects a dropped age');
ok(!factsSurvive(before, before.replace('Frederick Hildenbrand', 'The defendant').replace(/Hildenbrand/g, 'He'), 'long'), 'factsSurvive rejects a dropped name');
ok(!factsSurvive(before, before.replace('"One of his computers contained two versions of a poem."', '"The evidence was strong."'), 'long'), 'factsSurvive rejects a rewritten quote');

for (const ex of LONG_EXAMPLES) {
  const out = cleanPost(ex, 'long');
  ok(/^(ALERT|NEW|BREAKING|UPDATE):/.test(out), 'example long post keeps an opener: ' + ex.slice(0, 40));
  ok(!/#\w/.test(out), 'example long post has no hashtag after clean: ' + ex.slice(0, 40));
}
for (const ex of SHORT_EXAMPLES) {
  const out = cleanPost(ex, 'short');
  ok(/^(ALERT|NEW|BREAKING|UPDATE):/.test(out), 'example short post keeps an opener: ' + ex.slice(0, 40));
  ok(!out.includes('\n'), 'example short post stays one line');
}

const murder = cleanPost('ALERT: Man charged with murder after victim was killed.', 'short');
ok(/\bmurder\b/.test(murder) && /\bkilled\b/.test(murder), 'murder and killed stay uncensored');

ok(FB_SYSTEM.includes('storyteller'), 'FB system prompt keeps the storyteller voice');
ok(FB_SYSTEM.includes('ALL-CAPS emphasis'), 'FB system prompt requires ALL-CAPS hook emphasis');
ok(FB_SYSTEM.includes('including inside direct quotes'), 'FB system prompt censors inside quotes');
ok(FB_SYSTEM.includes('s*xual') && FB_SYSTEM.includes('r*pe') && FB_SYSTEM.includes('su*cide'), 'FB system prompt lists asterisk examples');
ok(FB_RULES.includes('175 to 245'), 'FB rules keep the 175-245 sweet spot');
ok(FB_RULES.includes('NEVER open with an inverted-pyramid news lead'), 'FB rules ban news-lead openings');
ok(FB_RULES.includes('ALWAYS use 1 or 2 ALL-CAPS emphasis words'), 'FB rules require ALL-CAPS hook emphasis');
ok(FB_RULES.includes('turning-point'), 'FB rules ask for turning-point paragraphs');
ok(FB_RULES.includes('including inside direct quotes'), 'FB rules censor inside quotes');
ok(FB_RULES.includes('s*xual') && FB_RULES.includes('motherf*cker') && FB_RULES.includes('ped*phile'), 'FB rules list censor examples');
ok(FB_RULES.includes('Do not rewrite the tweet as a news bulletin'), 'FB rules stop X posts from becoming dry news recaps');
ok(FB_EXAMPLES.includes('the Coast Guard saw RIGHT through it'), 'FB examples include the gold Christmas boat hook');
ok(FB_EXAMPLES.includes('The U.S. Coast Guard was not fooled.'), 'FB examples include the gold Coast Guard turning point');
ok(FB_EXAMPLES.includes('And that boat was not an isolated case.'), 'FB examples include the gold isolated-case turning point');
ok(FB_EXAMPLES.includes('House voted to OVERRULE Trump'), 'FB examples keep the posted Epstein hook');
ok(FB_EXAMPLES.includes('SECOND DINNER with Trump'), 'FB examples keep the posted Xi dinner hook');
ok(FB_EXAMPLES.includes('a string of Christmas lights was not enough to slip past the Coast Guard.'), 'FB examples keep the gold Christmas kicker');
ok(FB_EXAMPLES.includes('He chose to stay for dinner instead.'), 'FB examples keep the Xi kicker');
ok(!FB_EXAMPLES.includes('Then the federal numbers came out.'), 'FB examples no longer use the older Mamdani summary set');
ok(!FB_EXAMPLES.includes('The New York City Council just voted 41 to 8'), 'FB examples no longer open on the old council-vote news lead');
ok(!FB_EXAMPLES.includes('Agriculture Secretary Brooke Rollins sent messages'), 'FB examples no longer open on the old Rollins news lead');
ok(!FB_EXAMPLES.includes('and the receipts are wild'), 'FB examples no longer lead with the older Festivus set');
ok(opensAsNewsLead('The New York City Council just voted 41 to 8 to pass the Delivery Protection Act.'), 'old Amazon example opening is a news lead');

const fbItem = {
  src: 'Example Desk',
  title: 'NYC inflation outpaces nation under Mamdani',
  summary: 'Metro prices rose faster than the U.S. average.',
  kind: 'news',
};
const fbArt = {
  description: 'A federal inflation report covered New York prices.',
  paragraphs: ['Bureau of Labor Statistics figures showed New York metro prices rose faster than the national rate.'],
};
const fbPrompt = assembleFacebookPrompt(fbItem, fbArt);
ok(fbPrompt.includes(FB_RULES), 'FB prompt includes FB_RULES');
ok(fbPrompt.includes('The U.S. Coast Guard was not fooled.'), 'FB prompt includes the gold Christmas story example');
ok(fbPrompt.includes('MATERIAL:'), 'FB prompt includes MATERIAL');
ok(fbPrompt.includes('NYC inflation outpaces nation under Mamdani'), 'FB prompt includes the source title');
ok(fbPrompt.includes('Write the post as plain text only.'), 'FB prompt asks for plain text');
ok(!fbPrompt.includes('Return JSON only.'), 'FB prompt no longer asks for JSON');
ok(!fbPrompt.includes('The New York City Council just voted 41 to 8'), 'FB prompt does not include the old news-lead example');

const christmasPrompt = assembleFacebookPrompt({
  src: 'dailywire.com',
  title: 'Reading link…',
  summary: '',
  kind: 'news',
}, {
  title: 'Smugglers Try To Cloak Their Crimes In Christmas Decorations',
  paragraphs: ['The Coast Guard intercepted a 40-foot vessel covered in Christmas lights off Point Loma.'],
});
ok(christmasPrompt.includes('Smugglers Try To Cloak Their Crimes In Christmas Decorations'), 'FB prompt uses the fetched article title when the link card still says Reading link');
ok(!christmasPrompt.includes('the Coast Guard saw RIGHT through it'), 'FB prompt drops the Christmas example when writing that same story');
ok(christmasPrompt.includes('House voted to OVERRULE Trump'), 'FB prompt keeps a different approved example for the Christmas boat story');

const xPrompt = assembleFacebookPrompt({
  src: '@EricLDaugh',
  title: 'The Trump Justice Department just notified a federal judge it plans to obtain Texas voter rolls',
  kind: 'x',
}, { tweet: 'The Trump Justice Department just notified a federal judge it plans to obtain Texas voter rolls' });
ok(xPrompt.includes('do not rewrite it as a dry news bulletin'), 'X-post FB prompt tells the model not to write a news bulletin');
ok(xPrompt.includes('the Coast Guard saw RIGHT through it'), 'X-post FB prompt still includes the gold Christmas example');

const exampleBlocks = FB_EXAMPLES.split(/\nEXAMPLE:\n/).map((ex, i) => i === 0 ? ex.replace(/^EXAMPLE \(match[^\n]*\n/, '') : ex);
for (const block of exampleBlocks) {
  const parts = block.trim().split('\n\n');
  const shaped = finishPost(parts[0], parts.slice(1), 'Unrelated source headline about weather');
  ok(shaped.paragraphs.length >= 8 && shaped.paragraphs.length <= 12, 'approved FB example stays within 8-12 paragraphs: ' + parts[0].slice(0, 40));
  ok(shaped.words >= 150 && shaped.words <= 300, 'approved FB example stays within 150-300 words: ' + shaped.words);
  ok(!fbNeedsRewrite(shaped, 'Unrelated source headline about weather').length, 'approved FB example passes rewrite checks: ' + fbNeedsRewrite(shaped).join(', '));
  ok(!opensAsNewsLead(shaped.paragraphs[0]), 'approved FB example does not open as a news lead: ' + shaped.paragraphs[0].slice(0, 40));
}

const parsedPlain = parseFacebookDraft(exampleBlocks[0]);
ok(parsedPlain.paragraphs.includes('The U.S. Coast Guard was not fooled.'), 'plain parser keeps the gold Coast Guard turning point');
ok(headlineHasEmphasis(parsedPlain.headline), 'gold Christmas headline has ALL-CAPS emphasis');
ok(!headlineIsDryNews(parsedPlain.headline), 'gold Christmas headline is not a dry news lead');
const mashed = shapeParagraphs([...parsedPlain.paragraphs, 'Then the lawsuit hit.', 'Look closer at who was actually pulled off the streets.']);
ok(mashed.includes('Then the lawsuit hit.') && mashed.includes('Look closer at who was actually pulled off the streets.'), 'paragraph shaper keeps short turning-point beats');
ok(mashed.includes('The U.S. Coast Guard was not fooled.'), 'paragraph shaper keeps the gold Coast Guard beat');

const dryHeadline = 'The Trump Justice Department just put Texas on notice it wants the full unredacted voter rolls before the new governor takes over';
ok(!headlineHasEmphasis(dryHeadline), 'dry Texas headline has no ALL-CAPS emphasis');
ok(headlineIsDryNews(dryHeadline), 'dry Texas headline is flagged as news-lead writing');
const dryPost = finishPost(dryHeadline, [
  'Texas faced a massive backlog of voter registrations that sat unprocessed for months.',
  'A software glitch blocked applications from reaching county offices.',
  'Voters who had recently moved reported being turned away at polling places.',
  'The Department of Justice received complaints that eligible people could not cast ballots.',
  'On December 23 the Justice Department filed a notice in federal court.',
  'It plans to request the complete unredacted voter rolls on December 30.',
  'Then the timing became clear.',
  'The move comes weeks before the new governor is sworn in.',
  'The filing states the goal is to check whether eligible voters were disenfranchised.',
  'That deadline keeps the records in state hands while a Republican secretary of state is still in charge.',
], 'Texas voter rolls');
ok(fbNeedsRewrite(dryPost, 'Texas voter rolls').includes('headline missing ALL-CAPS emphasis'), 'dry Texas draft fails the rewrite gate');
ok(fbNeedsRewrite(dryPost, 'Texas voter rolls').includes('dry news headline'), 'dry Texas draft is flagged as a news headline');

const censorCases = [
  ['sexual', 's*xual'], ['Sexual', 'S*xual'], ['SEXUAL', 'S*XUAL'],
  ['sexually', 's*xually'], ['sexuality', 's*xuality'], ['sexes', 's*xes'], ['sex', 's*x'],
  ['shit', 'sh*t'], ['shitty', 'sh*tty'], ['bullshit', 'bullsh*t'],
  ['fuck', 'f*ck'], ['fucking', 'f*cking'], ['fucked', 'f*cked'], ['fucker', 'f*cker'], ['motherfucker', 'motherf*cker'],
  ['rape', 'r*pe'], ['Rape', 'R*pe'], ['raped', 'r*ped'], ['raping', 'r*ping'], ['rapist', 'r*pist'], ['rapists', 'r*pists'],
  ['bitch', 'b*tch'], ['bitches', 'b*tches'], ['bitching', 'b*tching'], ['bitchy', 'b*tchy'],
  ['porn', 'p*rn'], ['porno', 'p*rno'], ['pornography', 'p*rnography'], ['pornographic', 'p*rnographic'],
  ['suicide', 'su*cide'], ['suicidal', 'su*cidal'],
  ['asshole', 'a*shole'], ['dick', 'd*ck'], ['pussy', 'p*ssy'], ['cunt', 'c*nt'],
  ['whore', 'wh*re'], ['slut', 'sl*t'], ['prostitute', 'pr*stitute'], ['prostitution', 'pr*stitution'],
  ['pedophile', 'ped*phile'], ['molest', 'mol*st'], ['molested', 'mol*sted'], ['molestation', 'mol*station'],
];
for (const [raw, want] of censorCases) eq(censorText(raw), want, 'censor ' + raw);

eq(censorText('He said, "This sexual assault was rape."'), 'He said, "This s*xual assault was r*pe."', 'censor quotes, keep assault');
eq(
  censorText('scrape grape drape trapeze therapist assault class Sussex Essex sexton sextant shift Dickinson cocktail peacock retardant'),
  'scrape grape drape trapeze therapist assault class Sussex Essex sexton sextant shift Dickinson cocktail peacock retardant',
  'no false positives'
);

const censoredPost = finishPost(
  'Florida man charged after sexual videos and a rape claim',
  [
    'Neighbors still talk about the quiet house on the corner.',
    'Then the warrant came.',
    'Investigators said the files showed sexual abuse.',
    'And the deeper they looked, the worse it got.',
    'A witness told police, "He raped her and called it sex."',
    'The suspect called the case bullshit.',
    'Prosecutors added a molestation count.',
    'The therapist who treated the victim testified.',
    'Now the case is headed to trial.',
  ],
  'Florida man charged'
);
ok(censoredPost.headline.includes('s*xual') && censoredPost.headline.includes('r*pe'), 'FB headline is censored');
ok(censoredPost.body.includes('s*xual') && censoredPost.body.includes('r*ped') && censoredPost.body.includes('s*x'), 'FB body and quotes are censored');
ok(censoredPost.body.includes('bullsh*t') && censoredPost.body.includes('mol*station'), 'FB body censors compounds and molestation');
ok(censoredPost.body.includes('therapist') && !/sexual|rape|bullshit|molestation/i.test(censoredPost.full), 'FB post keeps therapist and drops raw sensitive words');

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('stylecheck ok', LONG_EXAMPLES.length, 'long examples', SHORT_EXAMPLES.length, 'short examples');
