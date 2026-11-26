// Read-only price API. Prices are integer paise. Every query uses the (symbol, date)
// primary key, so rows read stay proportional to rows returned.
import { createClient } from '@libsql/client/web';

export interface Env { TURSO_DATABASE_URL: string; TURSO_AUTH_TOKEN: string; API_KEY: string }

const MAX_SYMBOLS = 100;
const MAX_HISTORY_ROWS = 3000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL = /^[A-Z0-9&-]{1,20}$/;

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
      const r = await db.execute({
        sql: `SELECT symbol, name, isin FROM symbols WHERE symbol LIKE ? OR UPPER(name) LIKE ? ORDER BY symbol LIMIT 20`,
        args: [`${q}%`, `%${q}%`],
      });
      return json(r.rows);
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
    default:
      return json({ error: 'not found' }, 404, 0);
  }
}

export default { fetch: (req: Request, env: Env) => handle(req, env).catch(() => json({ error: 'server error' }, 500, 0)) };
