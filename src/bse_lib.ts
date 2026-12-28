// BSE equity bhavcopy (BhavCopy_BSE_CM udiff format, from 2024-01-01) -> rows for stocks
// that are NOT listed on NSE. NSE stocks keep their NSE prices; the same company is
// matched by ISIN. Prices become integer paise, like the NSE loader.
export type BseRow = {
  scrip: string; ticker: string; isin: string; name: string;
  open: number; high: number; low: number; close: number; volume: number;
};

const paise = (s: string) => Math.round(parseFloat(s) * 100);

// BSE answers a day with no file (holiday, not published yet) with HTTP 200 and an HTML page,
// so the only test is whether the text is a CSV for that day.
export function parseBse(csv: string, date: string): BseRow[] | null {
  if (!csv.startsWith('TradDt,')) return null;
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const col = Object.fromEntries(head.split(',').map((h, i) => [h, i]));
  const rows: BseRow[] = [];
  for (const line of lines) {
    const c = line.split(',');
    if (c[col.TradDt] !== date) return null; // a different day's file
    if (c[col.FinInstrmTp] !== 'STK') continue;
    const row = {
      scrip: c[col.FinInstrmId], ticker: c[col.TckrSymb], isin: c[col.ISIN], name: c[col.FinInstrmNm],
      open: paise(c[col.OpnPric]), high: paise(c[col.HghPric]),
      low: paise(c[col.LwPric]), close: paise(c[col.ClsPric]),
      volume: parseInt(c[col.TtlTradgVol], 10) || 0,
    };
    if (row.scrip && row.isin && row.close > 0) rows.push(row);
  }
  return rows;
}

// The symbol a BSE-only stock is stored under: its BSE ticker (ANJANIFOODS), or its numeric
// scrip code (511153) if that ticker already belongs to another company. Once chosen it is
// kept (`known`: ISIN -> symbol), so it never changes.
export function chooseBse(
  rows: BseRow[], nseIsins: Set<string>, known: Map<string, string>, taken: Set<string>,
): { symbol: string; row: BseRow }[] {
  const out: { symbol: string; row: BseRow }[] = [];
  for (const row of rows) {
    if (nseIsins.has(row.isin)) continue;
    let symbol = known.get(row.isin);
    if (!symbol) {
      symbol = taken.has(row.ticker) ? row.scrip : row.ticker;
      known.set(row.isin, symbol);
      taken.add(symbol);
    }
    out.push({ symbol, row });
  }
  return out;
}
