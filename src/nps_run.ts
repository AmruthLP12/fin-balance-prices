// Usage: npm run nps                        -> last 7 days (daily job)
//        npm run nps -- 2026-12-01 2026-12-14   -> a date range
//        add --dry to fetch, parse and compare without touching the database
//        add --force to reload days already marked ok
// Loads the official NPS NAV file, loads npsnav.in's NAVs for the same days, and
// records how they compare, so we can see whether our own data matches before moving off npsnav.
import { createClient } from '@libsql/client';
import { unzipSync, strFromU8 } from 'fflate';
import { readFileSync } from 'node:fs';
import { compareDay, parseNpsnavHistory, parseOfficial, type Nav, type Summary } from './nps_lib.ts';
import { trustLatest } from './nps_trust.ts';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const force = args.includes('--force');
const dates = args.filter((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));

const day = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const to = dates[1] ?? iso(new Date(Date.now() + 5.5 * 3600e3)); // today, IST
const from = dates[0] ?? iso(new Date(Date.parse(to) - 7 * day));
const UA = { 'User-Agent': 'Mozilla/5.0' };

const db = dry ? null : createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
if (!dry && !process.env.TURSO_DATABASE_URL) throw new Error('TURSO_DATABASE_URL missing');
if (db) await db.executeMultiple(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

// null = no file for that day (weekend, holiday, or not published yet)
async function downloadOfficial(date: string): Promise<string | null> {
  const [y, m, d] = date.split('-');
  const url = `https://www.npscra.proteantech.in/download/NAV_File_${d}${m}${y}.zip`;
  return retry(async () => {
    const res = await fetch(url, { headers: UA });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const name = Object.keys(files).find((n) => !n.startsWith('__MACOSX') && /\.(out|csv|txt)$/i.test(n));
    if (!name) throw new Error('no data file in the zip');
    return strFromU8(files[name]);
  });
}

async function npsnavHistory(code: string): Promise<Nav[]> {
  return retry(async () => {
    const res = await fetch(`https://npsnav.in/api/historical/${code}`, { headers: UA });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseNpsnavHistory(code, await res.json());
  });
}

const failed: string[] = [];
const official = new Map<string, Nav[]>(); // date -> rows loaded or read this run

for (let t = Date.parse(from); t <= Date.parse(to); t += day) {
  const date = iso(new Date(t));
  if (db && !force) {
    const done = await db.execute({ sql: `SELECT 1 FROM nps_runs WHERE date = ? AND status = 'ok'`, args: [date] });
    if (done.rows.length) {
      const r = await db.execute({ sql: `SELECT code, nav FROM nps_nav WHERE date = ? AND source = 'official'`, args: [date] });
      official.set(date, r.rows.map((x) => ({ code: String(x.code), nav: 0, micro: Number(x.nav), date, pfm: '', pfmName: '', name: '' })));
      continue;
    }
  }
  try {
    const text = await downloadOfficial(date);
    if (text === null) {
      console.log(`${date} no official file (weekend, holiday or not published yet)`);
      if (db && ![0, 6].includes(new Date(t).getUTCDay())) {
        await db.execute({ sql: `INSERT OR REPLACE INTO nps_runs VALUES (?, 'skipped', 0, 'no file')`, args: [date] });
      }
    } else {
      // the file's own date must be the day we asked for
      const rows = parseOfficial(text).filter((r) => r.date === date);
      if (!rows.length) throw new Error('file had no rows for this date');
      official.set(date, rows);
      if (db) {
        const stmts = rows.flatMap((r) => [
          { sql: `INSERT OR REPLACE INTO nps_schemes (code, pfm_code, pfm_name, name) VALUES (?, ?, ?, ?)`, args: [r.code, r.pfm, r.pfmName, r.name] },
          { sql: `INSERT OR IGNORE INTO nps_nav (source, code, date, nav) VALUES ('official', ?, ?, ?)`, args: [r.code, date, r.micro] },
        ]);
        for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500), 'write');
        await db.execute({ sql: `INSERT OR REPLACE INTO nps_runs VALUES (?, 'ok', ?, NULL)`, args: [date, rows.length] });
      }
      console.log(`${date} official: ${rows.length} schemes${dry ? ' (dry)' : ''}`);
    }
  } catch (e) {
    console.error(`${date} FAILED: ${e}`);
    failed.push(date);
    if (db) await db.execute({ sql: `INSERT OR REPLACE INTO nps_runs VALUES (?, 'failed', 0, ?)`, args: [date, String(e)] });
  }
  await new Promise((r) => setTimeout(r, 300));
}

// NPS Trust: every scheme's newest NAV, often a day ahead of the official file. Same-day,
// official, no licence problem. A failure here must not stop the rest of the job.
try {
  const rows = await trustLatest();
  if (db) {
    const stmts = rows.flatMap((r) => [
      { sql: `INSERT OR IGNORE INTO nps_schemes (code, pfm_code, pfm_name, name) VALUES (?, ?, ?, ?)`, args: [r.code, r.pfm, r.pfmName, r.name] },
      { sql: `INSERT OR IGNORE INTO nps_nav (source, code, date, nav) VALUES ('trust', ?, ?, ?)`, args: [r.code, r.date, r.micro] },
    ]);
    for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500), 'write');
  }
  console.log(`NPS Trust: ${rows.length} schemes for ${[...new Set(rows.map((r) => r.date))].join(', ')}${dry ? ' (dry)' : ''}`);
} catch (e) {
  console.error(`NPS Trust FAILED: ${e}`);
}

// official file vs NPS Trust, for the days where both exist (the trust side is whatever the
// database holds, from the daily dump and the backfill)
if (db) {
  for (const date of [...official.keys()].sort()) {
    const t = await db.execute({ sql: `SELECT code, nav FROM nps_nav WHERE source = 'trust' AND date = ?`, args: [date] });
    if (!t.rows.length) continue;
    const o = new Map(official.get(date)!.map((r) => [r.code, r.micro]));
    const { summary: s, diffs } = compareDay(date, o, new Map(t.rows.map((x) => [String(x.code), Number(x.nav)])));
    console.log(`${date}  official vs trust: matched ${s.matched}  different ${s.mismatched}  only official ${s.onlyOfficial}  only trust ${s.onlyNpsnav}`);
    for (const d of diffs.filter((x) => x.official !== null && x.npsnav !== null).slice(0, 5)) console.log(`   ${d.code}  official ${d.official}  trust ${d.npsnav}`);
    await db.execute({ sql: `INSERT OR REPLACE INTO nps_trust_compare VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [s.date, s.official, s.npsnav, s.both, s.matched, s.mismatched, s.onlyOfficial, s.onlyNpsnav, new Date().toISOString()] });
  }
}

// npsnav's side, for EVERY day in the window (not only the days the official file
// exists): the app reads our API first, so it must hold every day npsnav has.
// Schemes = those in the official files just read plus those saved before.
const codes = new Set([...official.values()].flatMap((rows) => rows.map((r) => r.code)));
if (db) for (const r of (await db.execute(`SELECT code FROM nps_schemes`)).rows) codes.add(String(r.code));

const theirs = new Map<string, Map<string, number>>(); // date -> code -> micro
const out: Nav[] = [];
if (codes.size) {
  const list = [...codes];
  let next = 0;
  // a few at a time, so ~300 schemes take about a minute and npsnav isn't hammered
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < list.length) {
      const code = list[next++];
      try {
        for (const r of await npsnavHistory(code)) {
          if (r.date < from || r.date > to) continue;
          if (!theirs.has(r.date)) theirs.set(r.date, new Map());
          theirs.get(r.date)!.set(code, r.micro);
          out.push(r);
        }
      } catch (e) { console.error(`npsnav ${code} FAILED: ${e}`); }
      await new Promise((r) => setTimeout(r, 150));
    }
  }));
}

if (db) {
  const stmts = out.map((r) => ({ sql: `INSERT OR IGNORE INTO nps_nav (source, code, date, nav) VALUES ('npsnav', ?, ?, ?)`, args: [r.code, r.date, r.micro] }));
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500), 'write');
}
console.log(`\nnpsnav days in window: ${[...theirs.keys()].sort().join(', ') || 'none'}`);
console.log(`official vs npsnav.in`);
for (const date of [...official.keys()].sort()) {
  const o = new Map(official.get(date)!.map((r) => [r.code, r.micro]));
  const { summary: s, diffs } = compareDay(date, o, theirs.get(date) ?? new Map());
  console.log(`${date}  official ${s.official}  npsnav ${s.npsnav}  matched ${s.matched}  different ${s.mismatched}  missing in npsnav ${s.onlyOfficial}  extra in npsnav ${s.onlyNpsnav}`);
  for (const d of diffs.slice(0, 5)) console.log(`   ${d.code}  official ${d.official ?? '-'}  npsnav ${d.npsnav ?? '-'}`);
  if (db) await save(s, diffs);
}

async function save(s: Summary, diffs: { date: string; code: string; official: number | null; npsnav: number | null }[]) {
  await db!.batch([
    { sql: `INSERT OR REPLACE INTO nps_compare VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [s.date, s.official, s.npsnav, s.both, s.matched, s.mismatched, s.onlyOfficial, s.onlyNpsnav, new Date().toISOString()] },
    { sql: `DELETE FROM nps_diffs WHERE date = ?`, args: [s.date] },
    ...diffs.map((d) => ({ sql: `INSERT INTO nps_diffs VALUES (?, ?, ?, ?)`, args: [d.date, d.code, d.official, d.npsnav] })),
  ], 'write');
}

if (failed.length) { console.error(`Failed: ${failed.join(', ')}`); process.exit(1); }
