// Fills the NPS history from NPS Trust, one scheme at a time, so the app can look up the
// NAV on any past date (e.g. an old contribution) from our own database.
//   npm run nps:backfill                  -> every scheme, full history (about 290K rows, once)
//   npm run nps:backfill -- --from 2018-01-01   only dates from then on
//   npm run nps:backfill -- --months 12   last 12 months only (cheap: a gap repair)
//   add --dry to download and count without writing, --force to redo schemes already done
// Turso free plan: 10M rows written / month, 5 GB. The full history is ~290K rows (~20 MB), a
// one-time cost, and re-runs skip finished schemes and use INSERT OR IGNORE.
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { trustHistory, trustLatest } from './nps_trust.ts';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const force = args.includes('--force');
const opt = (n: string) => args[args.indexOf(n) + 1];
const from = args.includes('--from') ? opt('--from') : '1970-01-01';
const months = args.includes('--months') ? parseInt(opt('--months'), 10) : 0;
const limit = args.includes('--limit') ? parseInt(opt('--limit'), 10) : Infinity; // for a trial run

const db = dry && !process.env.TURSO_DATABASE_URL ? null : createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
if (db) await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

// The schemes: those we know, plus whatever NPS Trust lists today.
const codes = new Set<string>();
for (const r of await trustLatest()) codes.add(r.code);
if (db) for (const r of (await db.execute(`SELECT code FROM nps_schemes`)).rows) codes.add(String(r.code));
const done = new Set<string>();
if (db && !force && !months) for (const r of (await db.execute(`SELECT code FROM nps_backfill`)).rows) done.add(String(r.code));

let todo = [...codes].sort().filter((c) => !done.has(c)).slice(0, limit);
console.log(`${codes.size} schemes, ${done.size} already done, loading ${todo.length}${dry ? ' (dry)' : ''}`);

let total = 0;
let written = 0; // rows really added (the rest were already there)
let failed = 0;
let next = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (next < todo.length) {
    const code = todo[next++];
    try {
      const rows = (await trustHistory(code, months)).filter((r) => r.date >= from);
      if (db && rows.length) {
        const stmts = rows.map((r) => ({ sql: `INSERT OR IGNORE INTO nps_nav (source, code, date, nav) VALUES ('trust', ?, ?, ?)`, args: [r.code, r.date, r.micro] }));
        for (let i = 0; i < stmts.length; i += 500) {
          for (const r of await db.batch(stmts.slice(i, i + 500), 'write')) written += r.rowsAffected;
        }
        await db.execute({ sql: `INSERT OR IGNORE INTO nps_schemes (code, pfm_code, pfm_name, name) VALUES (?, ?, ?, ?)`, args: [code, rows[0].pfm, rows[0].pfmName, rows[0].name] });
        if (!months && from === '1970-01-01') {
          await db.execute({ sql: `INSERT OR REPLACE INTO nps_backfill VALUES (?, ?, ?, ?)`, args: [code, rows.length, rows[rows.length - 1].date, new Date().toISOString()] });
        }
      }
      total += rows.length;
      console.log(`${code}: ${rows.length} days${rows.length ? `, ${rows[rows.length - 1].date} to ${rows[0].date}` : ''}`);
    } catch (e) {
      failed++;
      console.error(`${code} FAILED: ${e}`);
    }
    await new Promise((r) => setTimeout(r, 300)); // be gentle with npstrust.org.in
  }
}));
console.log(`\n${total} rows read, ${dry ? 'none written (dry)' : `${written} newly written (the rest were already stored)`}, ${failed} schemes failed`);
if (failed) process.exit(1);
