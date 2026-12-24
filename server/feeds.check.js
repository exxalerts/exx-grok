// Offline checks for article URL fallbacks and extraction. No network.
import {
  extractArticle, splitArticleSentences, isAmpUrl, canonicalArticleUrl, ampArticleUrl, articleAltUrls,
} from './feeds.js';

const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
const eq = (a, b, msg) => { if (a !== b) fails.push(`${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };

const amp = 'https://thehill.com/homenews/senate/6299414-rand-rand-paul-festivus-report/amp/';
const canon = 'https://thehill.com/homenews/senate/6299414-rand-rand-paul-festivus-report/';
ok(isAmpUrl(amp), 'hill /amp/ url is detected');
ok(!isAmpUrl(canon), 'canonical hill url is not treated as amp');
eq(canonicalArticleUrl(amp), canon, 'amp url normalizes to canonical');
eq(ampArticleUrl(canon), amp, 'canonical url can fall back to /amp/');
eq(ampArticleUrl(amp), amp, 'amp url stays amp after fallback helper');
ok(articleAltUrls(amp).includes(canon), 'amp fetch candidates include the canonical url');
ok(articleAltUrls(canon).includes(amp), 'canonical fetch candidates include the amp url');

const sentences = splitArticleSentences('Sen. Rand Paul (R-Ky.) on Wednesday issued the 12th iteration of his annual Festivus report.');
ok(sentences.join(' ').includes('Rand Paul (R-Ky.)'), 'sentence split keeps Sen. Rand Paul (R-Ky.)');
ok(sentences.length === 1, 'sentence split keeps Sen. and R-Ky. inside one sentence: ' + JSON.stringify(sentences));
ok(!sentences.some(s => s === 'Sen.' || s.startsWith(') on Wednesday')), 'sentence split does not drop the name at R-Ky.');

const ldHtml = `<html><head>
<script type="application/ld+json">${JSON.stringify({
  '@type': 'NewsArticle',
  headline: 'Rand Paul highlights $2 trillion in government waste',
  articleBody: 'Sen. Rand Paul (R-Ky.) on Wednesday issued the 12th iteration of his annual Festivus report, highlighting $2 trillion in what he described as government waste over the past year. Paul wrote that there is plenty of government waste to feast your eyes on. The report identified more than $2 trillion in wasted spending, including interest on the national debt and improper payments. Some of the specific costs included $237,595 for a study of wine moms and $952,155 for a study on monkeys.',
})}</script>
</head><body><article>
<p>Sen. Rand Paul (R-Ky.) on Wednesday issued the 12th iteration of his annual Festivus report, highlighting $2 trillion in what he described as government waste over the past year.</p>
<p>Paul wrote that there is plenty of government waste to feast your eyes on, from waste and fraud to mismanagement and misplaced priorities.</p>
<p>The 2026 Festivus report identified more than $2 trillion in wasted government spending, including interest on the national debt and improper payments.</p>
<p>Some of the specific costs that Paul called waste included $237,595 for a study examining the brain chemistry of wine moms.</p>
</article></body></html>`;
const extracted = extractArticle(ldHtml);
ok(extracted.paragraphs.join(' ').includes('Rand Paul (R-Ky.)'), 'extract keeps Rand Paul (R-Ky.) from the article');
ok(extracted.via === 'html', 'extract prefers html paragraphs over a json-ld blob');
ok(extracted.chars > 400, 'extract keeps a full article body');

const jsonOnly = `<html><head>
<link rel="canonical" href="${canon}">
<script type="application/ld+json">${JSON.stringify({
  articleBody: 'Sen. Rand Paul (R-Ky.) on Wednesday issued the 12th iteration of his annual Festivus report, highlighting $2 trillion in what he described as government waste over the past year. Paul wrote that there is plenty of government waste to feast your eyes on. The report identified more than $2 trillion in wasted spending, including interest on the national debt and improper payments. Some of the specific costs included $237,595 for a study of wine moms and $952,155 for a study on monkeys.',
})}</script>
</head><body></body></html>`;
const jsonExtract = extractArticle(jsonOnly);
ok(jsonExtract.paragraphs.join(' ').includes('Rand Paul (R-Ky.)'), 'json-ld fallback still keeps Sen. Rand Paul (R-Ky.)');
ok(articleAltUrls(amp, jsonOnly, amp).includes(canon), 'amp html canonical link is a fetch candidate');

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('feeds check ok', extracted.via, extracted.paragraphs.length, 'paragraphs');
