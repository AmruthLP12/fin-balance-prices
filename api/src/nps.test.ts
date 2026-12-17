import assert from 'node:assert/strict';
import { nps } from './index.ts';

// the newest day wins even from the weakest source; on the same day official > trust > npsnav
const days = nps([
  { date: '2026-12-16', source: 'trust', nav: 3 },
  { date: '2026-12-15', source: 'npsnav', nav: 2 },
  { date: '2026-12-15', source: 'trust', nav: 20 },
  { date: '2026-12-15', source: 'official', nav: 200 },
  { date: '2026-12-14', source: 'npsnav', nav: 1 },
  { date: '2026-12-14', source: 'trust', nav: 10 },
]);
assert.deepEqual(days.map((d) => [d.date, d.source]), [['2026-12-16', 'trust'], ['2026-12-15', 'official'], ['2026-12-14', 'trust']]);
console.log('nps merge ok');
