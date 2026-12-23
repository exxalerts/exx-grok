// Offline checks for story-photo filtering. No network.
import { collectStoryImages, isJunkImageUrl } from './feeds.js';

const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

ok(isJunkImageUrl('https://cdn.example.com/logo.png'), 'logo urls are junk');
ok(isJunkImageUrl('https://cdn.example.com/author-headshot.jpg'), 'author headshots are junk');
ok(isJunkImageUrl('https://cdn.example.com/related-thumb.jpg'), 'related thumbnails are junk');
ok(!isJunkImageUrl('https://cdn.example.com/news/mamdani-city-hall.jpg'), 'story photos are kept');
ok(isJunkImageUrl('https://s.abcnews.com/images/US/abc_news_default_2000x2000_update_4x3t_384.jpg'), 'ABC default placeholders are junk');
ok(!isJunkImageUrl('https://ewscripps.brightspotcdn.com/dims4/default/1c86b52/resize/1200x630/quality/90/story.jpg'), 'CDN default transform paths stay usable');

const html = `
<html><head>
<meta property="og:image" content="https://cdn.example.com/lead-city-hall.jpg">
</head><body>
<header><img src="https://cdn.example.com/site-logo.png" width="80" height="40"></header>
<aside class="related"><img src="https://cdn.example.com/related-story.jpg" width="320" height="180"></aside>
<article>
  <img src="https://cdn.example.com/lead-city-hall.jpg" width="1200" height="800">
  <img src="https://cdn.example.com/council-vote.jpg" width="1100" height="700">
  <img src="https://cdn.example.com/author-avatar.jpg" width="64" height="64" class="author-avatar">
  <img src="https://cdn.example.com/ad-banner.jpg" width="728" height="90">
  <img src="https://cdn.example.com/mayor-podium.jpg" width="1000" height="660">
  <img src="https://cdn.example.com/extra-gallery-4.jpg" width="1000" height="660">
  <img src="https://cdn.example.com/extra-gallery-5.jpg" width="1000" height="660">
</article>
</body></html>`;

const images = collectStoryImages(html, 'https://news.example.com/story', 'https://cdn.example.com/lead-city-hall.jpg');
ok(images[0] === 'https://cdn.example.com/lead-city-hall.jpg', 'lead photo stays first');
ok(images.includes('https://cdn.example.com/council-vote.jpg'), 'inline story photo is kept');
ok(images.includes('https://cdn.example.com/mayor-podium.jpg'), 'second inline story photo is kept');
ok(!images.some(u => /logo|related|avatar|ad-banner/.test(u)), 'logos, related thumbs, avatars, and ads are dropped');
ok(images.length <= 4, 'story photos are capped at 4');
ok(!images.includes('https://cdn.example.com/extra-gallery-5.jpg'), 'extra gallery photos beyond the cap are dropped');

const variantHtml = `
<meta property="og:image" content="https://cdn.example.com/story_hpMain_16x9.jpg?w=1600">
<article>
  <img src="https://cdn.example.com/story_hpMain.jpg" width="1200" height="800">
  <img src="https://cdn.example.com/other-story_square.jpg?w=208" width="208" height="208">
  <img src="https://cdn.example.com/scene-two.jpg" width="1000" height="700">
</article>`;
const variants = collectStoryImages(variantHtml, 'https://news.example.com/story', 'https://cdn.example.com/story_hpMain_16x9.jpg?w=1600');
ok(variants.length === 2, 'variant crops of the lead collapse and tiny related squares drop: ' + variants.join(' | '));
ok(variants.includes('https://cdn.example.com/scene-two.jpg'), 'a second full story photo is kept');
ok(!variants.some(u => /square|w=208/.test(u)), 'related square thumbs are dropped');

const cdnHtml = `
<meta property="og:image" content="https://static.foxnews.com/uploads/story-lead.png">
<article>
  <img src="https://a57.foxnews.com/uploads/1200/675/story-lead.png?ve=1" width="1200" height="675">
  <img src="https://cdn.example.com/t_focal-260x130/related-card.jpg" width="260" height="130">
  <img src="https://cdn.example.com/inline-scene.jpg" width="1100" height="700">
</article>`;
const cdn = collectStoryImages(cdnHtml, 'https://news.example.com/story', 'https://static.foxnews.com/uploads/story-lead.png');
ok(cdn.filter(u => /story-lead/.test(u)).length === 1, 'CDN size variants of the lead collapse to one photo');
ok(!cdn.some(u => /260x130|related-card/.test(u)), 'small transformed related cards are dropped');
ok(cdn.includes('https://cdn.example.com/inline-scene.jpg'), 'a distinct inline story photo is kept');

const placeholderOnly = collectStoryImages(
  '<meta property="og:image" content="https://s.abcnews.com/images/US/abc_news_default_2000x2000_update_16x9_992.jpg">',
  'https://abcnews.com/story',
  'https://s.abcnews.com/images/US/abc_news_default_2000x2000_update_4x3t_384.jpg'
);
ok(placeholderOnly.length === 0, 'placeholder-only stories attach no photos');

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('images ok', images.length, 'photos');
