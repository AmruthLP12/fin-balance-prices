import assert from 'node:assert/strict';
import { parseAmfi } from './amfi_lib.ts';

const rows = parseAmfi([
  'Scheme Code;ISIN;ISIN;Scheme Name;Plan;Option;Net Asset Value;Date',
  'Axis Mutual Fund',
  '120503;INF846K01EW2;-;Axis ELSS;Direct Plan;Growth Option;118.5582;28-Dec-2026',
  '1;-;-;No NAV;Direct;Growth;N.A.;28-Dec-2026',
  '2;-;-;Bad date;Direct;Growth;10.0;28-13-2026',
  '',
].join('\r\n'));
assert.deepEqual(rows, [{ code: 120503, date: '2026-12-28', nav: '118.5582' }]);
console.log('amfi_lib ok');
