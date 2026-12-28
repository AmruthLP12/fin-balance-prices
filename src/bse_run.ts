// Usage: npm run bse                          -> last 5 days (daily job)
//        npm run bse -- 2024-01-01 2026-12-24   -> backfill a range (BSE has new-layout files from 2024-01-01)
//        add --dry to parse without touching the database
// Loads BSE-only stocks (not on NSE) next to the NSE ones, so the app can find and price them.
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { parseBse, chooseBse } from './bse_lib.ts';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const force = args.includes('--force');
const dates = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const day = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const to = dates[1] ?? iso(new Date(Date.now() + 5.5 * 3600e3)); // today, IST
const from = dates[0] ?? iso(new Date(Date.parse(to) - 5 * day));

const db = createClient({
  url: process.env.TURSO_DATABASE_URL ?? 'file::memory:',
  authToken: process.env.TURSO_AUTH_TOKEN,
});
if (!dry && !process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL missing');
if (!dry) await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

const col = async (sql: string) => (await db.execute(sql)).rows;
// dry runs have no database: nothing is known, so every BSE stock looks BSE-only
const nse = new Set<string>(dry ? [] : (await col(`SELECT isin FROM symbols WHERE exchange='NSE' AND active=1 AND isin IS NOT NULL AND isin != ''`)).map((r) => String(r.isin)));
const known = new Map<string, string>(dry ? [] : (await col(`SELECT isin, symbol FROM symbols WHERE exchange='BSE'`)).map((r) => [String(r.isin), String(r.symbol)] as [string, string]));
const taken = new Set<string>(dry ? [] : (await col(`SELECT symbol FROM symbols`)).map((r) => String(r.symbol)));

async function download(date: string): Promise<string> {
  const [y, m, d] = date.split('-');
  const url = `https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_${y}${m}${d}_F_0000.CSV`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bseindia.com/' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const failed: string[] = [];
for (let t = Date.parse(from); t <= Date.parse(to); t += day) {
  const date = iso(new Date(t));
  const wd = new Date(t).getUTCDay();
  if (wd === 0 || wd === 6) continue;
  if (!dry && !force) {
    const done = await db.execute({ sql: `SELECT 1 FROM bse_runs WHERE date = ? AND status = 'ok'`, args: [date] });
    if (done.rows.length) continue;
  }
  try {
    const rows = parseBse(await download(date), date);
    if (rows === null) {
      console.log(`${date} no file (holiday or not published)`);
      if (!dry) await db.execute({ sql: `INSERT OR REPLACE INTO bse_runs VALUES (?, 'skipped', 0, 'no file')`, args: [date] });
    } else {
      const picked = chooseBse(rows, nse, known, taken);
      if (!dry) {
        const stmts = picked.flatMap(({ symbol, row: r }) => [
          { sql: `INSERT OR IGNORE INTO symbols (symbol, exchange, name, isin, active) VALUES (?, 'BSE', ?, ?, 1)`, args: [symbol, r.name, r.isin] },
          { sql: `INSERT OR IGNORE INTO prices (symbol, date, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            args: [symbol, date, r.open, r.high, r.low, r.close, r.volume] },
        ]);
        for (let i = 0; i < stmts.length; i += 1000) await db.batch(stmts.slice(i, i + 1000), 'write');
        await db.execute({ sql: `INSERT OR REPLACE INTO bse_runs VALUES (?, 'ok', ?, NULL)`, args: [date, picked.length] });
      }
      console.log(`${date} ${picked.length} BSE-only of ${rows.length} rows${dry ? ' (dry)' : ''}`);
    }
  } catch (e) {
    console.error(`${date} FAILED: ${e}`);
    failed.push(date);
    if (!dry) await db.execute({ sql: `INSERT OR REPLACE INTO bse_runs VALUES (?, 'failed', 0, ?)`, args: [date, String(e)] });
  }
  await new Promise((r) => setTimeout(r, 300));
}
if (failed.length) { console.error(`Failed: ${failed.join(', ')}`); process.exit(1); }
