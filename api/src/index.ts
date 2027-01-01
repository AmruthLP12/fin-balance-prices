// Read-only price API. Prices are integer paise. Every query uses the (symbol, date)
// primary key, so rows read stay proportional to rows returned.
import { createClient } from '@libsql/client/web';

export interface Env { TURSO_DATABASE_URL: string; TURSO_AUTH_TOKEN: string; API_KEY: string }

const MAX_SYMBOLS = 100;
const MAX_HISTORY_ROWS = 3000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL = /^[A-Z0-9&-]{1,20}$/;

const CODE = /^[A-Z0-9]{3,12}$/;
// Which source wins when several have the same day. NPS Trust and the CRA file are both
// official; npsnav.in is only a gap filler (its licence is non-commercial). A day that only
// one source has is served from that source, and the newest day always wins over the source.
const ORDER = ['official', 'trust', 'npsnav'];
const rank = (s: string) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
export const nps = (rows: any[]) => {
  // rows: {date, source, nav}; one per date, best source first
  const byDate = new Map<string, any>();
  for (const r of rows) {
    const cur = byDate.get(r.date);
    if (!cur || rank(r.source) < rank(cur.source)) byDate.set(r.date, r);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
};

const json = (body: unknown, status = 200, maxAge = 300) =>
  Response.json(body, { status, headers: { 'Cache-Control': `public, max-age=${maxAge}` } });
const bad = (msg: string) => json({ error: msg }, 400, 0);

function symbolsParam(p: URLSearchParams): string[] | null {
  const list = (p.get('symbols') ?? '').toUpperCase().split(',').filter(Boolean);
  return list.length && list.length <= MAX_SYMBOLS && list.every((s) => SYMBOL.test(s)) ? list : null;
}

// Constant-time-ish compare so the key can't be guessed byte by byte.
function sameKey(a: string, b: string) {
  if (!b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function handle(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405, 0);
  if (!sameKey(req.headers.get('x-api-key') ?? '', env.API_KEY)) return json({ error: 'unauthorized' }, 401, 0);

  const url = new URL(req.url);
  const p = url.searchParams;
  const db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });

  switch (url.pathname) {
    case '/status': {
      const r = await db.execute(`SELECT MAX(date) AS last_ok FROM job_runs WHERE status = 'ok'`);
      return json({ lastOkDate: r.rows[0].last_ok });
    }
    case '/symbols': {
      const q = (p.get('q') ?? '').trim().toUpperCase();
      if (q.length < 2) return bad('q needs at least 2 characters');
      // Every word must appear in the symbol or the name (NSE names are short, e.g.
      // "ZERODHAAMC - MID150CASE", so "zerodha midcap 150" has to match word by word).
      const words = q.replace(/[%_]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
      if (!words.length) return bad('q needs at least 2 characters');
      const r = await db.execute({
        sql: `SELECT symbol, name, isin FROM symbols WHERE ${words.map(() => '(symbol LIKE ? OR UPPER(name) LIKE ?)').join(' AND ')}
              ORDER BY symbol LIKE ? DESC, symbol LIMIT 20`,
        args: [...words.flatMap((w) => [`%${w}%`, `%${w}%`]), `${words[0]}%`],
      });
      return json(r.rows);
    }
    // Which exchange each symbol's prices come from: NSE, or BSE for BSE-only stocks.
    case '/symbols/exchange': {
      const symbols = symbolsParam(p);
      if (!symbols) return bad(`symbols: 1-${MAX_SYMBOLS} uppercase tickers, comma separated`);
      const r = await db.execute({
        sql: `SELECT symbol, exchange FROM symbols WHERE symbol IN (${symbols.map(() => '?').join(',')})`,
        args: symbols,
      });
      return json(r.rows, 200, 3600);
    }
    case '/prices/latest': {
      const symbols = symbolsParam(p);
      if (!symbols) return bad(`symbols: 1-${MAX_SYMBOLS} uppercase tickers, comma separated`);
      const rs = await db.batch(symbols.map((s) => ({
        sql: `SELECT symbol, date, close, open, high, low, volume FROM prices WHERE symbol = ? ORDER BY date DESC LIMIT 2`,
        args: [s],
      })), 'read');
      // latest row plus the close before it, so the app can show the day change
      return json(rs.flatMap((r) => r.rows.length ? [{ ...r.rows[0], prevClose: r.rows[1]?.close ?? null }] : []));
    }
    case '/prices/history': {
      const symbol = (p.get('symbol') ?? '').toUpperCase();
      const from = p.get('from') ?? '1970-01-01';
      const to = p.get('to') ?? '9999-12-31';
      if (!SYMBOL.test(symbol) || !DATE.test(from) || !(DATE.test(to) || p.get('to') === null)) return bad('symbol, from, to=YYYY-MM-DD');
      const r = await db.execute({
        sql: `SELECT date, open, high, low, close, volume FROM prices WHERE symbol = ? AND date >= ? AND date <= ? ORDER BY date LIMIT ?`,
        args: [symbol, from, to, MAX_HISTORY_ROWS],
      });
      return json(r.rows);
    }
    case '/prices/since': {
      const symbols = symbolsParam(p);
      const date = p.get('date') ?? '';
      if (!symbols || !DATE.test(date)) return bad('symbols and date=YYYY-MM-DD required');
      const rs = await db.batch(symbols.map((s) => ({
        sql: `SELECT symbol, date, open, high, low, close, volume FROM prices WHERE symbol = ? AND date > ? ORDER BY date LIMIT ?`,
        args: [s, date, MAX_HISTORY_ROWS],
      })), 'read');
      return json(rs.flatMap((r) => r.rows));
    }
    // ---- Mutual fund NAVs: the latest one per scheme, from AMFI's file ----
    case '/mf/latest': {
      const codes = (p.get('codes') ?? '').split(',').filter(Boolean);
      if (!codes.length || codes.length > MAX_SYMBOLS || !codes.every((c) => /^\d{1,9}$/.test(c))) return bad(`codes: 1-${MAX_SYMBOLS} scheme codes, comma separated`);
      const r = await db.execute({
        sql: `SELECT code, date, nav FROM mf_nav WHERE code IN (${codes.map(() => '?').join(',')})`,
        args: codes.map(Number),
      });
      return json(r.rows);
    }
    case '/mf/history': {
      const code = p.get('code') ?? '';
      const from = p.get('from') ?? '1970-01-01';
      const to = p.get('to') ?? '9999-12-31';
      if (!/^\d{1,9}$/.test(code) || !DATE.test(from) || !(DATE.test(to) || p.get('to') === null)) return bad('code, from, to=YYYY-MM-DD');
      // newest first
      const r = await db.execute({
        sql: `SELECT date, nav FROM mf_history WHERE code = ? AND date >= ? AND date <= ? ORDER BY date DESC LIMIT ?`,
        args: [Number(code), from, to, MAX_HISTORY_ROWS],
      });
      return json(r.rows);
    }
    // ---- NPS NAVs: official NPS CRA file + npsnav.in, merged per day (see ORDER) ----
    case '/nps/schemes': {
      const r = await db.execute(`SELECT code, pfm_code AS pfmCode, pfm_name AS pfmName, name FROM nps_schemes ORDER BY code`);
      return json(r.rows);
    }
    case '/nps/latest': {
      const codes = (p.get('codes') ?? '').toUpperCase().split(',').filter(Boolean);
      if (!codes.length || codes.length > MAX_SYMBOLS || !codes.every((c) => CODE.test(c))) return bad(`codes: 1-${MAX_SYMBOLS} scheme codes, comma separated`);
      const rs = await db.batch(codes.map((c) => ({
        // the latest two days from every source
        sql: `SELECT date, source, nav FROM nps_nav WHERE code = ? ORDER BY date DESC, source LIMIT 6`,
        args: [c],
      })), 'read');
      return json(rs.flatMap((r, i) => {
        const days = nps(r.rows as any[]);
        return days.length ? [{ code: codes[i], date: days[0].date, nav: Number(days[0].nav) / 1e6, source: days[0].source,
          prevDate: days[1]?.date ?? null, prevNav: days[1] ? Number(days[1].nav) / 1e6 : null }] : [];
      }));
    }
    case '/nps/history': {
      const code = (p.get('code') ?? '').toUpperCase();
      const from = p.get('from') ?? '1970-01-01';
      const to = p.get('to') ?? '9999-12-31';
      if (!CODE.test(code) || !DATE.test(from) || !(DATE.test(to) || p.get('to') === null)) return bad('code, from, to=YYYY-MM-DD');
      const r = await db.execute({
        sql: `SELECT date, source, nav FROM nps_nav WHERE code = ? AND date >= ? AND date <= ? ORDER BY date DESC LIMIT ?`,
        args: [code, from, to, MAX_HISTORY_ROWS],
      });
      // newest first, like npsnav.in
      return json(nps(r.rows as any[]).map((x) => ({ date: x.date, nav: Number(x.nav) / 1e6, source: x.source })));
    }
    case '/nps/first': {
      // The scheme's earliest NAV, and whether its full history has been backfilled
      // (then "nothing before this date" means the scheme did not exist yet).
      const code = (p.get('code') ?? '').toUpperCase();
      if (!CODE.test(code)) return bad('code required');
      const [d, b] = await db.batch([
        { sql: `SELECT MIN(date) AS date FROM nps_nav WHERE code = ?`, args: [code] },
        { sql: `SELECT 1 FROM nps_backfill WHERE code = ?`, args: [code] },
      ], 'read');
      return json({ date: d.rows[0]?.date ?? null, backfilled: b.rows.length > 0 }, 200, 3600);
    }
    case '/nps/compare': {
      const days = Math.min(Math.max(parseInt(p.get('days') ?? '30', 10) || 30, 1), 365);
      if (p.get('source') === 'trust') {
        // official file vs NPS Trust
        const t = await db.execute({ sql: `SELECT * FROM nps_trust_compare ORDER BY date DESC LIMIT ?`, args: [days] });
        const rows = t.rows as any[];
        const ok = rows.slice(0, 10).length >= 10 && rows.slice(0, 10).every((x) => Number(x.mismatched) === 0 && Number(x.both) > 0);
        return json({ readyToSwitch: ok, days: rows }, 200, 60);
      }
      const r = await db.execute({ sql: `SELECT * FROM nps_compare ORDER BY date DESC LIMIT ?`, args: [days] });
      const rows = r.rows as any[];
      const recent = rows.slice(0, 10);
      // clean = the last 10 compared days match exactly and npsnav missed nothing
      const ready = recent.length >= 10 && recent.every((x) => Number(x.mismatched) === 0 && Number(x.only_official) === 0);
      return json({ readyToSwitch: ready, days: rows }, 200, 60);
    }
    case '/nps/diffs': {
      const date = p.get('date') ?? '';
      if (!DATE.test(date)) return bad('date=YYYY-MM-DD required');
      const r = await db.execute({ sql: `SELECT code, official, npsnav FROM nps_diffs WHERE date = ? ORDER BY code LIMIT 500`, args: [date] });
      return json(r.rows, 200, 60);
    }
    default:
      return json({ error: 'not found' }, 404, 0);
  }
}

export default { fetch: (req: Request, env: Env) => handle(req, env).catch(() => json({ error: 'server error' }, 500, 0)) };
