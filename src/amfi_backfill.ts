// Usage: npm run amfi:backfill       -> loads one more month of NAV history, newest first
//        npm run amfi:backfill -- 3  -> loads three more months
// Run it as often as you like; finished months are remembered and skipped.
// A month is about 170,000 rows of Turso's 10M writes a month.
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { downloadHistory, saveHistory } from './amfi_history.ts';

if (!process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL missing');
const count = Number(process.argv[2] ?? 1);
if (!Number.isInteger(count) || count < 1 || count > 12) throw new Error('months to load: 1 to 12');

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const done = new Set((await db.execute('SELECT month FROM mf_backfill')).rows.map((r) => String(r.month)));

const today = new Date(Date.now() + 5.5 * 3600e3); // IST
let [y, m] = [today.getUTCFullYear(), today.getUTCMonth()];
for (let loaded = 0; loaded < count; m--) {
  const first = new Date(Date.UTC(y, m, 1)); // a negative month rolls back into earlier years
  const month = first.toISOString().slice(0, 7);
  if (done.has(month)) continue;
  const last = new Date(Math.min(Date.UTC(y, m + 1, 0), today.getTime()));
  const rows = await downloadHistory(first, last);
  // An error page or a cut download must not mark the month as done.
  if (rows.length < 1000 && last.getUTCDate() > 7) throw new Error(`${month}: only ${rows.length} NAVs, not marked done`);
  const written = await saveHistory(db, rows);
  await db.execute({ sql: `INSERT OR REPLACE INTO mf_backfill VALUES (?, ?, datetime('now'))`, args: [month, rows.length] });
  console.log(`${month} ${rows.length} NAVs, ${written} rows written`);
  loaded++;
}
