// Offline checks for @EXXAlerts prompt assembly and post-processing. No network, no API keys.
import { STYLE_FINDINGS, SHORT_EXAMPLES, LONG_EXAMPLES, RULES_SHORT, RULES_LONG, CENSOR } from './style.js';
import { cleanPost, polish, headlineOverlap, headlineNeedsWork, factsSurvive, assemblePostPrompt } from './ai.js';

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

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('stylecheck ok', LONG_EXAMPLES.length, 'long examples', SHORT_EXAMPLES.length, 'short examples');
