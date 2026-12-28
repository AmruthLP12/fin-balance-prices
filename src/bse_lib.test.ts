import assert from 'node:assert/strict';
import { parseBse, chooseBse } from './bse_lib.ts';

const head = 'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4';
const line = (d: string, id: string, isin: string, tck: string, nm: string, close: string) =>
  `${d},${d},CM,BSE,STK,${id},${isin},${tck},X,,,,,${nm},1.00,2.00,0.50,${close},${close},1.00,,1.00,,,100,1,1,F1,1,,,,,`;
const csv = [head,
  line('2026-12-24', '511153', 'INE111', 'ANJANIFOODS', 'Anjani Foods Limited', '33.25'),
  line('2026-12-24', '500002', 'INE117', 'ABB', 'ABB INDIA LIMITED', '7572.00'),
  line('2026-12-24', '999999', 'INE999', 'ZERO', 'Zero Ltd', '0.00'),
  line('2026-12-24', '531223', 'INE222', 'ABB', 'Other ABB Ltd', '5.50')].join('\n');

const rows = parseBse(csv, '2026-12-24')!;
assert.equal(rows.length, 3); // the zero close is dropped
assert.equal(rows[0].close, 3325); // paise
assert.equal(parseBse('<!DOCTYPE html><html>', '2026-12-24'), null); // BSE's page for a no-file day
assert.equal(parseBse(csv, '2026-12-23'), null); // another day's file

// NSE-listed companies (by ISIN) are skipped; ticker clash falls back to the scrip code
const known = new Map<string, string>();
const taken = new Set(['ABB']); // ABB is an NSE symbol already
const picked = chooseBse(rows, new Set(['INE117']), known, taken);
assert.deepEqual(picked.map((p) => p.symbol), ['ANJANIFOODS', '531223']);
// a later day gives the same symbols
assert.deepEqual(chooseBse(rows, new Set(['INE117']), known, taken).map((p) => p.symbol), ['ANJANIFOODS', '531223']);
console.log('bse_lib ok');
