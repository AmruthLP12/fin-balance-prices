// Usage: npm run fetch                      -> last 5 days (daily job)
//        npm run fetch -- 2023-11-26 2026-11-25   -> backfill a range
//        add --dry to parse without touching the database
import { createClient } from '@libsql/client';
import { unzipSync, strFromU8 } from 'fflate';
import { readFileSync } from 'node:fs';
import { parseBhavcopy, type Row } from './parse.ts';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const force = args.includes('--force');
const dates = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));

const NEW_FORMAT_FROM = '2024-01-01';
const day = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const to = dates[1] ?? iso(new Date(Date.now() + 5.5 * 3600e3)); // today, IST
const from = dates[0] ?? iso(new Date(Date.parse(to) - 5 * day));

const db = dry ? null : createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
if (!dry && !process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL missing');
if (db) await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

// null = no file that day (weekend/holiday/not published yet)
async function download(date: string): Promise<string | null> {
  const [y, m, d] = date.split('-');
  const mon = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][+m - 1];
  const url = date >= NEW_FORMAT_FROM
    ? `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${y}${m}${d}_F_0000.csv.zip`
    : `https://nsearchives.nseindia.com/content/historical/EQUITIES/${y}/${mon}/cm${d}${mon}${y}bhav.csv.zip`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
      return strFromU8(Object.values(files)[0]);
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

async function save(date: string, rows: Row[]) {
  const stmts = rows.flatMap((r) => [
    { sql: `INSERT OR IGNORE INTO symbols (symbol, exchange, name, isin, active) VALUES (?, 'NSE', ?, ?, ?)`,
      // a symbol first seen in old files is not in today's file, so it is delisted/renamed
      args: [r.symbol, r.name || null, r.isin || null, date >= NEW_FORMAT_FROM ? 1 : 0] },
    { sql: `INSERT OR IGNORE INTO prices (symbol, date, open, high, low, close, volume) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [r.symbol, date, r.open, r.high, r.low, r.close, r.volume] },
  ]);
  for (let i = 0; i < stmts.length; i += 1000) await db!.batch(stmts.slice(i, i + 1000), 'write');
}

const failed: string[] = [];
for (let t = Date.parse(from); t <= Date.parse(to); t += day) {
  const date = iso(new Date(t));
  const wd = new Date(t).getUTCDay();
  if (wd === 0 || wd === 6) continue; // no weekend files
  if (db && !force) {
    const done = await db.execute({ sql: `SELECT 1 FROM job_runs WHERE date = ? AND status = 'ok'`, args: [date] });
    if (done.rows.length) continue; // already loaded, saves writes
  }
  try {
    const csv = await download(date);
    if (csv === null) {
      console.log(`${date} no file (holiday or not published)`);
      if (db) await db.execute({ sql: `INSERT OR REPLACE INTO job_runs VALUES (?, 'skipped', 0, 'no file')`, args: [date] });
    } else {
      const rows = parseBhavcopy(csv);
      if (db) {
        await save(date, rows);
        await db.execute({ sql: `INSERT OR REPLACE INTO job_runs VALUES (?, 'ok', ?, NULL)`, args: [date, rows.length] });
      }
      console.log(`${date} ${rows.length} rows${dry ? ' (dry)' : ''}`);
    }
  } catch (e) {
    console.error(`${date} FAILED: ${e}`);
    failed.push(date);
    if (db) await db.execute({ sql: `INSERT OR REPLACE INTO job_runs VALUES (?, 'failed', 0, ?)`, args: [date, String(e)] });
  }
  await new Promise((r) => setTimeout(r, 300)); // be polite to NSE
}
if (failed.length) { console.error(`Failed: ${failed.join(', ')}`); process.exit(1); } // turns the Action red
