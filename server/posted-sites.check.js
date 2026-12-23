// node server/posted-sites.check.js
// Posted-site marks: several pages per draft, no duplicate site, URL + card id keys, unpost clears them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as FB from './fb.js';

const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };
const labels = d => (d?.posted?.postedSites || []).map(s => s.label).join(',');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-posted-'));
await FB.init(dir);

check(FB.normUrl('https://www.Example.com/Story/?utm_source=x') === 'example.com/Story', 'norm www/utm ' + FB.normUrl('https://www.Example.com/Story/?utm_source=x'));
check(FB.normUrl('https://twitter.com/User/status/9?s=20') === 'x.com/User/status/9', 'norm x ' + FB.normUrl('https://twitter.com/User/status/9?s=20'));
check(FB.normUrl('https://x.com/User/status/9') === FB.normUrl('https://twitter.com/User/status/9?s=20'), 'x and twitter match');

const xUrl = 'https://twitter.com/ExampleDesk/status/42?s=20';
FB.restore({
  drafts: [
    {
      id: 'd-x', storyId: 'card-x-42', origin: 'x4',
      source: { title: 'Desk post about a vote', url: xUrl, kind: 'x' },
      headline: 'Hook headline', body: 'Write-up body for the desk post goes here.',
    },
    {
      id: 'd-old', storyId: 'card-old', origin: 'facebook',
      source: { title: 'Older wire story', url: 'https://example.com/wire' },
      headline: 'Older hook', body: 'Older body copy for the wire story.',
      posted: { at: Date.now(), account: 'CK' },
    },
  ],
});

let r = FB.setPosted('d-x', { posted: true, account: 'APN' });
check(labels(r.draft) === 'APN', 'first site ' + labels(r.draft));
check(r.draft.posted.postedAccounts.join(',') === 'APN', 'postedAccounts');
check(!!r.siteMarks['id:card-x-42'], 'keyed by card id');
check(!!r.siteMarks['url:x.com/ExampleDesk/status/42'], 'keyed by normalized url');
check(r.already === false, 'first add is new');

r = FB.setPosted('d-x', { posted: true, account: 'APN' });
check(r.already === true, 'second APN is already posted');
check(r.alreadySites.join(',') === 'APN', 'alreadySites ' + r.alreadySites);
check(r.draft.posted.postedSites.length === 1, 'no duplicate APN');

r = FB.setPosted('d-x', { posted: true, account: 'TP' });
check(labels(r.draft) === 'APN,TP', 'added TP ' + labels(r.draft));
r = FB.setPosted('d-x', { posted: true, account: 'CR' });
check(labels(r.draft) === 'APN,TP,CR', 'added CR ' + labels(r.draft));
check(r.draft.posted.account === 'APN', 'primary account stays the first known page');

r = FB.setPosted('d-x', { posted: true, site: '  My Page  ' });
check(labels(r.draft) === 'APN,TP,CR,My Page', 'custom site ' + labels(r.draft));
check(r.draft.posted.postedSites.some(s => s.custom && s.id === 'other:my page'), 'custom id');

r = FB.setPosted('d-x', { posted: true, site: 'my page' });
check(r.already === true && r.draft.posted.postedSites.length === 4, 'custom site is case-insensitive');

r = FB.setPosted('d-x', { posted: true, site: 'American Patriot News' });
check(r.already === true && r.draft.posted.postedSites.length === 4, 'full APN name does not duplicate');

FB.restore({
  drafts: [{
    id: 'd-x-again', storyId: 'card-x-42', origin: 'x4',
    source: { title: 'Desk post about a vote', url: xUrl, kind: 'x' },
    headline: 'Second hook', body: 'A second write-up of the same post.',
  }],
});
r = FB.setPosted('d-x-again', { posted: true, account: 'APN' });
check(r.already === true, 'same card cannot be marked APN twice');
check(!r.draft.posted, 'second draft stays unmarked when the page is already used');
check(FB.snapshot().siteMarks['url:x.com/ExampleDesk/status/42'].postedSites.filter(s => s.id === 'APN').length === 1, 'one APN badge on the shared url');

const old = FB.snapshot().drafts.find(d => d.id === 'd-old');
check(labels(old) === 'CK', 'legacy account mark ' + labels(old));
check(!!FB.snapshot().siteMarks['id:card-old'], 'legacy card key');

if (!FB.inQuiet()) {
  const seeded = FB.absorb([
    { title: 'Nick Shirley opens a new office', url: 'https://example.com/nick-office', src: 'Fox News', summary: 'Nick Shirley office', ts: 2_000 },
    { title: 'Ilhan Omar faces a new question', url: 'https://example.com/omar-question', src: 'Fox News', summary: 'Ilhan Omar question', ts: 5_000 },
  ]);
  const nick = seeded.stories.find(s => /Nick Shirley/.test(s.title));
  const omar = seeded.stories.find(s => /Ilhan Omar/.test(s.title));
  check(!!nick && !!omar, 'seeded both facebook stories');
  if (nick && omar) {
    FB.restore({
      drafts: [{
        id: 'd-nick', storyId: nick.id, origin: 'facebook',
        source: { title: nick.title, url: nick.url },
        headline: 'Nick hook', body: 'Nick write-up body for the office story.',
      }],
    });
    const hidden = FB.snapshot().stories.map(s => s.id);
    check(!hidden.includes(nick.id), 'open draft leaves the column');
    check(hidden[0] === omar.id, 'other card stays put');
    FB.setPosted('d-nick', { posted: true, account: 'CK' });
    const back = FB.snapshot().stories.map(s => s.id);
    check(back[0] === omar.id, 'posted card is not moved to the top');
    check(back.includes(nick.id), 'posted source card comes back');
    const nickKey = 'url:' + FB.normUrl(nick.url);
    check(FB.snapshot().siteMarks[nickKey]?.postedAccounts?.[0] === 'CK', 'facebook url mark');
  }
} else {
  console.log('quiet hours: skipped facebook column order check');
}

const kept = labels(FB.snapshot().drafts.find(d => d.id === 'd-x'));
await FB.init(dir);
check(labels(FB.snapshot().drafts.find(d => d.id === 'd-x')) === kept, 'survives reload ' + labels(FB.snapshot().drafts.find(d => d.id === 'd-x')));
check(!!FB.snapshot().siteMarks['url:x.com/ExampleDesk/status/42'], 'url key survives reload');

const cleared = FB.setPosted('d-x', { posted: false });
check(!cleared.draft.posted, 'unpost clears the record');
check(!cleared.siteMarks['url:x.com/ExampleDesk/status/42'], 'unpost clears the url marker');
check(!cleared.siteMarks['id:card-x-42'], 'unpost clears the card marker');
check(!!cleared.siteMarks['id:card-old'], 'unpost leaves other stories marked');

FB.removeDraft('d-old');
check(!FB.snapshot().siteMarks['id:card-old'], 'delete clears that card marker');

if (fails.length) {
  console.error(fails.join('\n'));
  process.exit(1);
}
console.log('posted sites ok');
fs.rmSync(dir, { recursive: true, force: true });
