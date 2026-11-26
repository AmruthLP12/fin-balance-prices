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
console.log('parse ok');
