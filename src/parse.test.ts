import assert from 'node:assert/strict';
import { parseBhavcopy } from './parse.ts';

const csv = `TradDt,SctySrs,TckrSymb,ISIN,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,TtlTradgVol
2026-11-25,EQ,TCS,INE467B01029,TCS LTD,3000.50,3050.00,2990.00,3040.25,12345
2026-11-25,GB,SGBJUN28,IN0020200104,GOLD BOND,1.00,1.00,1.00,1.00,5
2026-11-25,EQ,DEAD,INE000000000,NO TRADE,0,0,0,0,0
`;
const r = parseBhavcopy(csv);
assert.equal(r.length, 1);                 // bond series and zero close dropped
assert.equal(r[0].close, 304025);          // paise
assert.equal(r[0].open, 300050);
assert.equal(r[0].volume, 12345);

// Old layout (pre-2024): no name column, ISIN optional
const oldCsv = `SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,
20MICRONS,EQ,46,47.9,45.7,47.55,47.5,46.05,36282,1719201.35,4-JAN-2010,
X,N1,1,1,1,1,1,1,1,1,4-JAN-2010,
`;
const o = parseBhavcopy(oldCsv);
assert.equal(o.length, 1);
assert.equal(o[0].close, 4755);
assert.equal(o[0].name, '');
console.log('parse ok');
