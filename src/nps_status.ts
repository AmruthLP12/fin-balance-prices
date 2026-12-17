// Shows what the NPS tables hold, so you can check a backfill really landed.
//   npm run nps:status
import { createClient } from '@libsql/client';

const db = createClient({ url: process.env.TURSO_DATABASE_URL!, authToken: process.env.TURSO_AUTH_TOKEN });
const q = async (sql: string) => (await db.execute(sql)).rows;

console.log('rows per source:');
for (const r of await q(`SELECT source, COUNT(*) n, COUNT(DISTINCT code) schemes, MIN(date) oldest, MAX(date) newest FROM nps_nav GROUP BY source`))
  console.log(`  ${r.source}: ${r.n} rows, ${r.schemes} schemes, ${r.oldest} to ${r.newest}`);

const done = await q(`SELECT COUNT(*) n, SUM(rows) r FROM nps_backfill`);
const known = await q(`SELECT COUNT(*) n FROM nps_schemes`);
console.log(`backfill finished for ${done[0].n} of ${known[0].n} known schemes (${done[0].r ?? 0} rows)`);

const lacking = await q(`SELECT s.code, s.name FROM nps_schemes s LEFT JOIN nps_backfill b ON b.code = s.code WHERE b.code IS NULL ORDER BY s.code`);
if (lacking.length) {
  console.log(`not backfilled (${lacking.length}; the CRA file lists some schemes NPS Trust does not):`);
  for (const r of lacking.slice(0, 20)) console.log(`  ${r.code}  ${r.name}`);
}
