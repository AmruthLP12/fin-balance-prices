// NSE equity bhavcopy (CM udiff format) -> rows. Prices become integer paise.
export type Row = {
  symbol: string; name: string; isin: string;
  open: number; high: number; low: number; close: number; volume: number;
};

// EQ = normal, BE/BZ = trade-for-trade/surveillance, SM = SME. Skips bonds, ETFs-in-debt, etc.
const SERIES = new Set(['EQ', 'BE', 'BZ', 'SM']);
const paise = (s: string) => Math.round(parseFloat(s) * 100);

export function parseBhavcopy(csv: string): Row[] {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const col = Object.fromEntries(head.split(',').map((h, i) => [h, i]));
  const rows: Row[] = [];
  for (const line of lines) {
    const c = line.split(',');
    if (!SERIES.has(c[col.SctySrs])) continue;
    const row = {
      symbol: c[col.TckrSymb], name: c[col.FinInstrmNm], isin: c[col.ISIN],
      open: paise(c[col.OpnPric]), high: paise(c[col.HghPric]),
      low: paise(c[col.LwPric]), close: paise(c[col.ClsPric]),
      volume: parseInt(c[col.TtlTradgVol], 10) || 0,
    };
    if (row.symbol && row.close > 0) rows.push(row); // drops NaN and zero closes
  }
  return rows;
}
