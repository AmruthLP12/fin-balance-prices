// Runs the handler against the real database using ../.env (any Turso token works for reads).
import assert from 'node:assert/strict';
import { handle } from './index.ts';

const env = { TURSO_DATABASE_URL: process.env.TURSO_DATABASE_URL!, TURSO_AUTH_TOKEN: process.env.TURSO_AUTH_TOKEN!, API_KEY: 'test-key' };
const get = (path: string, key = 'test-key') =>
  handle(new Request(`https://x${path}`, { headers: { 'x-api-key': key } }), env);

assert.equal((await get('/status', 'wrong')).status, 401);
assert.equal((await get('/prices/latest?symbols=tcs;drop')).status, 400);

const latest = await (await get('/prices/latest?symbols=TCS,RELIANCE,NOPE')).json() as any[];
assert.equal(latest.length, 2);                       // unknown symbol is just omitted
assert.ok(latest[0].close > 0 && latest[0].prevClose > 0);

const hist = await (await get('/prices/history?symbol=TCS&from=2026-11-01')).json() as any[];
assert.ok(hist.length > 5 && hist[0].date < hist.at(-1).date);

const since = await (await get('/prices/since?symbols=TCS&date=2026-11-18')).json() as any[];
assert.ok(since.every((r) => r.date > '2026-11-18'));

const found = await (await get('/symbols?q=reli')).json() as any[];
assert.ok(found.some((s) => s.symbol === 'RELIANCE'));
// several words: each must match the symbol or the name, in any order
const words = await (await get('/symbols?q=industries%20reliance')).json() as any[];
assert.ok(words.some((s) => s.symbol === 'RELIANCE'));

// NPS (skipped until the loader has run once: npm run nps)
const npsHas = await (await get('/nps/schemes')).json().catch(() => []) as any[];
if (npsHas.length) {
  const l = await (await get(`/nps/latest?codes=${npsHas[0].code}`)).json() as any[];
  assert.ok(l[0].nav > 0 && /^\d{4}-\d{2}-\d{2}$/.test(l[0].date));
  assert.equal((await get('/nps/latest?codes=bad;x')).status, 400);
  const c = await (await get('/nps/compare?days=5')).json() as any;
  assert.ok(Array.isArray(c.days) && typeof c.readyToSwitch === 'boolean');
}

const st = await (await get('/status')).json() as any;
assert.match(st.lastOkDate, /^\d{4}-\d{2}-\d{2}$/);
console.log('api ok', { latest: latest[0], lastOkDate: st.lastOkDate });
