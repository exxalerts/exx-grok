// node server/marks.check.js
// Posted account marks: APN/TP/CR/CK toggle, persist, unmark, and legacy Redis/file shapes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Marks from './marks.js';

const fails = [];
const check = (cond, msg) => { if (!cond) fails.push(msg); };
const accts = m => (m?.postedAccounts || []).join(',');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exx-marks-'));
fs.writeFileSync(path.join(dir, 'posted.json'), JSON.stringify({
  'legacy-bool': { at: Date.now(), title: 'Old posted story' },
  'legacy-account': { at: Date.now(), title: 'Old CK story', account: 'CK' },
  'legacy-bad': 'not-json-object',
  'legacy-array-accounts': { at: Date.now(), title: 'Array accounts', accounts: ['TP', 'nope'] },
}));

await Marks.init(dir);
let listed = await Marks.list();
check(!!listed['legacy-bool']?.legacy, 'legacy boolean mark loads');
check(accts(listed['legacy-account']) === 'CK', 'legacy account field maps to CK: ' + accts(listed['legacy-account']));
check(!listed['legacy-bad'], 'garbage mark is skipped');
check(accts(listed['legacy-array-accounts']) === 'TP', 'array accounts keep TP');

check(Marks.normalizeMark('{bad') == null, 'invalid json string is ignored');
check(Marks.normalizeMark(null) == null, 'null mark is ignored');
check(Marks.isAccount('cr') && Marks.isAccount('CK') && !Marks.isAccount('XX'), 'account validation');

let m = await Marks.set('story-1', true, 'A headline', 'APN');
check(accts(m) === 'APN', 'set APN ' + accts(m));
m = await Marks.set('story-1', true, 'A headline', 'TP');
check(accts(m) === 'APN,TP', 'add TP ' + accts(m));
m = await Marks.set('story-1', true, 'A headline', 'CR');
check(accts(m) === 'APN,TP,CR', 'add CR ' + accts(m));
m = await Marks.set('story-1', true, 'A headline', 'CK');
check(accts(m) === 'APN,TP,CR,CK', 'add CK ' + accts(m));

listed = await Marks.list();
check(accts(listed['story-1']) === 'APN,TP,CR,CK', 'list keeps all four');

m = await Marks.set('story-1', false, 'A headline', 'TP');
check(accts(m) === 'APN,CR,CK', 'unmark TP ' + accts(m));
m = await Marks.set('story-1', false, 'A headline', 'APN');
m = await Marks.set('story-1', false, 'A headline', 'CR');
m = await Marks.set('story-1', false, 'A headline', 'CK');
check(m == null, 'unmark last account clears the story');
listed = await Marks.list();
check(!listed['story-1'], 'cleared story is gone from list');

let threw = false;
try { await Marks.set('story-2', true, 'Nope', 'XX'); } catch (e) { threw = e.code === 400; }
check(threw, 'invalid account is rejected');

await Marks.set('legacy-bool', true, 'Old posted story', 'CR');
listed = await Marks.list();
check(accts(listed['legacy-bool']) === 'CR', 'legacy mark converts when CR is set');

const saved = JSON.parse(fs.readFileSync(path.join(dir, 'posted.json'), 'utf8'));
check(saved['legacy-account']?.accounts?.CK, 'CK persisted to file');

if (fails.length) {
  console.error('FAILED:\n- ' + fails.join('\n- '));
  process.exit(1);
}
console.log('posted marks check: ok');
