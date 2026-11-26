# fin-balance-prices

NSE end-of-day prices in Turso, plus a read-only API for the FinBalance app. Prices are integer paise.

## Price loader (root)
- `npm run fetch` loads the last 5 days. `npm run fetch -- 2024-01-01 2026-11-25` backfills a range. `--dry` parses only.
- Two NSE file layouts are handled: new (from 2024-01-01) and old (back to 1998, no company name, ISIN only from ~2011). Symbols first seen in old files are stored with `active = 0`. Holidays log "skipped".
- `.github/workflows/daily.yml` runs it at 19:00 IST on weekdays. Secrets: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (write token).

## API (`api/`, Cloudflare Worker)
All requests need an `x-api-key` header.

| Endpoint | Returns |
|---|---|
| `/status` | `{lastOkDate}` of the last loaded day |
| `/symbols?q=reli` | up to 20 matches |
| `/prices/latest?symbols=TCS,INFY` | latest row plus `prevClose` (max 100 symbols) |
| `/prices/history?symbol=TCS&from=2025-01-01&to=...` | daily rows, max 3000 |
| `/prices/since?symbols=TCS,INFY&date=2026-11-18` | rows after a date, for the app's incremental sync |

Deploy once, from `api/`:
```
npm install
npx wrangler login
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN   # the READ-ONLY token
npx wrangler secret put API_KEY            # any long random string
npx wrangler deploy
```
Local run: copy `.dev.vars.example` to `.dev.vars`, fill it, then `npm run dev`.
`npm test` checks every endpoint against the real database using `../.env`.
