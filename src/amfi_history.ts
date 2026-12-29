// AMFI's NAV history report: every scheme's NAVs between two dates (at most 90 days).
// Same columns as NAVAll.txt where it matters (code first, NAV and date 7th and 8th).
import type { Client } from '@libsql/client';
import { parseAmfi, type MfNav } from './amfi_lib.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;

export async function downloadHistory(from: Date, to: Date): Promise<MfNav[]> {
  const url = `https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt=${dmy(from)}&todt=${dmy(to)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseAmfi(await res.text());
}

/** Adds the NAVs that are not there yet; returns how many were written. */
export async function saveHistory(db: Client, rows: MfNav[]): Promise<number> {
  let written = 0;
  const sql = `INSERT OR IGNORE INTO mf_history (code, date, nav) VALUES (?, ?, ?)`;
  for (let i = 0; i < rows.length; i += 1000) {
    const out = await db.batch(rows.slice(i, i + 1000).map((r) => ({ sql, args: [r.code, r.date, r.nav] })), 'write');
    written += out.reduce((n, o) => n + o.rowsAffected, 0);
  }
  return written;
}
