import assert from 'node:assert/strict';
import { parseOfficial, parseNpsnavHistory, compareDay, readyToSwitch } from './nps_lib.ts';

const file = `12/11/2026,PFM001,SBI PENSION FUNDS PRIVATE LIMITED,SM001001,SBI PENSION FUND SCHEME - CENTRAL GOVT,51.7386\r
12/11/2026,PFM002,UTI PENSION FUND LIMITED,SM002001,NPS TRUST- A/C - UTI PENSION FUND SCHEME - CENTRAL GOVT,50.1\r
junk line
`;
const off = parseOfficial(file);
assert.equal(off.length, 2);
assert.equal(off[0].date, '2026-12-11');          // MM/DD/YYYY
assert.equal(off[0].micro, 51738600);
assert.equal(off[1].name, 'NPS TRUST- A/C - UTI PENSION FUND SCHEME - CENTRAL GOVT');

const hist = parseNpsnavHistory('SM001001', { data: [{ date: '11-12-2026', nav: 51.7386 }, { date: '10-12-2026', nav: 51.5728 }] });
assert.equal(hist[0].date, '2026-12-11');
assert.equal(hist[1].micro, 51572800);

const o = new Map(off.map((r) => [r.code, r.micro]));
const same = compareDay('2026-12-11', o, new Map([['SM001001', 51738600], ['SM002001', 50100000]]));
assert.equal(same.summary.matched, 2);
assert.equal(same.diffs.length, 0);

const diff = compareDay('2026-12-11', o, new Map([['SM001001', 51738601], ['SM009999', 1]]));
assert.equal(diff.summary.mismatched, 1);
assert.equal(diff.summary.onlyOfficial, 1);       // SM002001 missing in npsnav
assert.equal(diff.summary.onlyNpsnav, 1);
assert.equal(diff.diffs.length, 3);

const good = { date: 'd', official: 5, npsnav: 5, both: 5, matched: 5, mismatched: 0, onlyOfficial: 0, onlyNpsnav: 0 };
assert.equal(readyToSwitch(Array(10).fill(good)), true);
assert.equal(readyToSwitch([...Array(9).fill(good), { ...good, mismatched: 1 }]), false);
assert.equal(readyToSwitch(Array(5).fill(good)), false); // not enough days yet
console.log('nps lib ok');
