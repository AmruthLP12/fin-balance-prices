// Usage: npm run amfi     (add --dry to parse without touching the database)
// Keeps the latest NAV of every mutual fund scheme from AMFI's daily file, so the app
// asks for the few it holds instead of downloading the whole file.
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { parseAmfi } from './amfi_lib.ts';
import { downloadHistory, saveHistory } from './amfi_history.ts';

const dry = process.argv.includes('--dry');
if (!dry && !process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL missing');

const res = await fetch('https://portal.amfiindia.com/spages/NAVAll.txt', { headers: { 'User-Agent': 'Mozilla/5.0' } });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const rows = parseAmfi(await res.text());
// The file has thousands of schemes; far fewer means AMFI sent an error page or a cut file.
if (rows.length < 1000) throw new Error(`only ${rows.length} NAVs in the file`);

let written = 0;
if (!dry) {
  const db = createClient({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN });
  await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  // Only a newer date (or a corrected NAV) is written, to stay inside Turso's write limit.
  const sql = `INSERT INTO mf_nav (code, date, nav) VALUES (?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET date = excluded.date, nav = excluded.nav
    WHERE excluded.date > mf_nav.date OR (excluded.date = mf_nav.date AND excluded.nav <> mf_nav.nav)`;
  for (let i = 0; i < rows.length; i += 1000) {
    const out = await db.batch(rows.slice(i, i + 1000).map((r) => ({ sql, args: [r.code, r.date, r.nav] })), 'write');
    written += out.reduce((n, o) => n + o.rowsAffected, 0);
  }
}
const newest = rows.reduce((a, r) => (r.date > a ? r.date : a), '');
// The last week of history too, so a skipped day is filled by the next run.
if (!dry) {
  const db = createClient({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN });
  const added = await saveHistory(db, await downloadHistory(new Date(Date.now() - 7 * 86400000), new Date()));
  console.log(`history: ${added} rows added`);
}
console.log(`${rows.length} schemes, newest ${newest}, ${written} rows written${dry ? ' (dry)' : ''}`);
