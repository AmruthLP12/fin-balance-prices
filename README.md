# fin-balance-prices

Free end-of-day NSE stock prices for the FinBalance app: a loader that fills a Turso database every weekday, and a small read-only API in front of it.

```
NSE website ──(daily file)──> GitHub Action ──writes──> Turso (SQLite in the cloud)
                              (npm run fetch)                  │
                                                         reads │ (read-only token)
FinBalance app <──(x-api-key)── Cloudflare Worker (api/) <─────┘
```

Three pieces, each with its own credentials:

| Piece | What it does | Credentials it holds |
|---|---|---|
| **Loader** (`src/`) | Downloads NSE's daily price file, saves it to Turso | Turso **write** token |
| **GitHub Action** (`.github/workflows/daily.yml`) | Runs the loader on a schedule | Same write token, as GitHub Secrets |
| **Worker / API** (`api/`) | Answers price requests from the app | Turso **read-only** token + `API_KEY` |

## Data

- **Source:** NSE end-of-day "bhavcopy" files. Free and official, but only closing data (open, high, low, close, volume), no live prices.
- **Coverage:** 2000-01-03 to the latest trading day. NSE has files back to 1998; earlier years were not loaded.
- **BSE-only stocks** are added by a second job, see below.
- **Series kept:** `EQ`, `BE`, `BZ`, `SM` (normal, trade-for-trade, surveillance, SME). Bonds, T-bills and other series are skipped. About 3,300 stocks per day today.
- **Prices are integer paise.** 251730 means ₹2,517.30. Divide by 100 for rupees.
- **Prices are raw, not split-adjusted.** A stock that split 1:5 shows a lower price after the split date. The empty `corporate_actions` table is reserved for adjusting later.
- **Two NSE file layouts** are handled: new (from 2024-01-01) and old (1998-2023). The old files have no company name, and ISIN only from about 2011, so delisted stocks have an empty name. Symbols found only in old files are stored with `active = 0` (delisted or renamed).

### Tables (`schema.sql`)

| Table | Holds |
|---|---|
| `prices` | One row per stock per day. Primary key `(symbol, date)` is the only index. |
| `symbols` | One row per ticker: name, ISIN, `active` flag. |
| `job_runs` | One row per day the loader tried: `ok`, `skipped` (no file, i.e. holiday or not yet published) or `failed` (with the error). |
| `corporate_actions` | Reserved for splits and bonuses. Empty. |

The loader creates missing tables itself, so `schema.sql` never needs to be run by hand.

## BSE-only stocks

Some listed companies trade only on BSE (Anjani Foods, Amerise Biosciences and about 2,300 others). The `bse` job loads them next to the NSE ones, so the app can search and price them the same way.

- **Source:** BSE's daily equity bhavcopy, `BhavCopy_BSE_CM_0_0_0_YYYYMMDD_F_0000.CSV` (the new layout, available from 2024-01-01). A day with no file (holiday, not published yet) comes back as an HTML page with HTTP 200, not a 404; the loader treats that as "no file".
- **Only companies not on NSE:** a BSE row is skipped when its ISIN belongs to an active NSE symbol. NSE-listed stocks keep their NSE price. So the NSE job must have run first (the Action runs `bse` after `fetch`).
- **Symbol:** the BSE ticker (`ANJANIFOODS`). If another company already uses that ticker, the numeric scrip code (`511153`) is used instead. Once chosen, a company keeps its symbol. Rows are in the same `symbols` (with `exchange = 'BSE'`) and `prices` tables, so `/symbols`, `/prices/*` need no change.
- **All BSE groups are kept** (A, B, X, XT, T, Z, M, ...), stocks only (`FinInstrmTp = STK`). BSE-only companies are mostly small or thinly traded, so a close can be unchanged for days.
- **Runs:** `bse_runs` table (one row per day, like `job_runs`).

| Command | What it does |
|---|---|
| `npm run bse` | Last 5 days (the daily job) |
| `npm run bse -- 2024-01-01 2026-12-24` | A date range (backfill; about 2,300 price rows a day, about 1.6M rows for everything since 2024-01-01, so use a later start date if you are close to Turso's monthly limit) |
| `npm run bse -- 2026-12-24 --dry` | Fetch and parse, write nothing |
| `npm run bse -- <date> --force` | Reload days already marked ok |

Not done: BSE history before 2024 (older, different file layout), split adjustment (same as NSE).

## Mutual fund NAVs

`npm run amfi` reads AMFI's daily `NAVAll.txt` and keeps the latest NAV of every scheme in `mf_nav`
(about 14,000 rows; only newer or corrected NAVs are written). The `amfi` job in `daily.yml` runs it on both
schedules. The app asks `GET /mf/latest?codes=120503,119551` for the schemes it holds, and downloads the AMFI
file itself only when this answer is missing or old.

Past NAVs are in `mf_history`, served newest first by `GET /mf/history?code=120503&from=&to=`. The daily job
adds the last week's; older months are loaded by hand, as slowly as you like:

```
npm run amfi:backfill        # one more month, newest first (about 170,000 rows)
npm run amfi:backfill -- 3   # three more months
```

The app uses this history only when MFapi cannot give it.

`npm run amfi -- --dry` parses the file without touching the database.

## NPS NAVs (official file next to npsnav.in)

The FinBalance app gets NPS NAVs from npsnav.in, which is a hobby site and can lag (on 15 Dec it still had 11 Dec as its latest day). This loader builds our own copy and compares it with npsnav, so the app can move off npsnav once ours is proven.

- **Official source:** the NPS CRA daily NAV file, `https://www.npscra.proteantech.in/download/NAV_File_DDMMYYYY.zip` (the same file linked as "Download current NAV" on the CRA's NAV Search page). It is a zip with one `.out` text file: `MM/DD/YYYY,PFM code,PFM name,scheme code,scheme name,NAV` (the date is month first), about 294 schemes a day. Scheme codes are the same as npsnav's (`SM001001`).
- **What we saw (15 Dec 2026):** the official file for a day appears about the next business day, not that evening (the 11 Dec file was published on 14 Dec). Some weekdays have **no** file at all (10 Dec, 1 Dec, 24 Nov), while npsnav has those days. So neither source is complete alone; the API merges them. NAVs matched exactly (294 of 294 schemes) on every day compared so far (7, 8, 9, 11 Dec).
- **The job:** `npm run nps` (a second job in the same Action, so it can't stop the stock prices) loads the official file for the last 7 days, loads npsnav's NAVs for the same days, writes both to `nps_nav` (one row per scheme, day and `source`) and records the comparison. It skips days already loaded and only calls npsnav for days not yet compared or where npsnav was missing schemes (so a late npsnav fills in by itself).

| Command | What it does |
|---|---|
| `npm run nps` | Last 7 days (the daily job) |
| `npm run nps -- 2026-12-01 2026-12-14` | A date range |
| `npm run nps -- 2026-12-07 --dry` | Fetch, parse and compare, write nothing (needs no `.env`) |
| `npm run nps -- <date> --force` | Reload days already marked ok |

Tables: `nps_schemes` (code, PFM, name), `nps_nav` (`source` = `official` or `npsnav`, NAV as integer micro-rupees: 51.7386 is 51738600), `nps_runs` (per-day status), `nps_compare` (per-day counts: both, matched, mismatched, only in one source) and `nps_diffs` (the schemes that differ or are missing).

API (same `x-api-key`):

| Endpoint | Returns |
|---|---|
| `/nps/schemes` | Every scheme: code, PFM, name |
| `/nps/latest?codes=SM001001,SM002001` | Latest NAV per scheme with the day before it (for the daily change), and which source it came from. Up to 100 codes |
| `/nps/history?code=SM001001&from=2026-01-01` | Daily NAVs, newest first, like npsnav |
| `/nps/compare?days=30` | The daily comparison rows and `readyToSwitch` |
| `/nps/diffs?date=2026-12-11` | Which schemes differ that day |

**Sources.** Three, per day and scheme, in the `nps_nav` table: `official` (the CRA zip, a day or two late), `trust` (NPS Trust's NAV report, usually the newest day, also official) and `npsnav` (npsnav.in, a gap filler only: its data is licensed for non-commercial use). The API serves, for each day, the first of official, trust, npsnav that has it (`ORDER` in `api/src/index.ts`); the newest day always wins over the source. `/nps/first?code=` (a scheme's earliest NAV and whether its history is backfilled), `/nps/compare?source=trust` shows official vs trust per day, and `readyToSwitch` there is true after 10 clean days. Once npsnav's side is no longer needed, delete the npsnav part of `src/nps_run.ts`.

**Backfill (old contribution dates).** The daily job only keeps the last week, so older dates are empty until you run the backfill once. It reads each scheme's whole history from NPS Trust (1 request per scheme, about 4,000 rows each, about 290K rows in all):

```
npm run nps:backfill -- --dry --limit 3     # trial: downloads, writes nothing
npm run nps:backfill                        # everything, once (needs TURSO_* in .env)
npm run nps:backfill -- --from 2018-01-01   # smaller: only dates from then on
npm run nps:backfill -- --months 12         # repair a gap in the last year
```

Or in GitHub: Actions > NPS backfill > Run workflow. Finished schemes are remembered (`nps_backfill`), so a stopped run resumes. Cost on the Turso free plan (10M rows written a month, 5 GB): the full history is about 290K rows written once (3% of a month) and about 20 MB. Writes are `INSERT OR IGNORE`, so re-running is cheap. The daily job writes about 300 rows a day.

Not done: the app still reads npsnav only (it would need the API URL and key); the official file lags, so for same-day NAVs a third source (each pension fund's own NAV page, linked from the CRA page) is the next step.

## Setup (one time)

1. Create a Turso database. Get its URL (`libsql://...`) and two tokens:
   ```bash
   turso db tokens create fin-balance              # write token, for the loader
   turso db tokens create fin-balance --read-only  # read-only token, for the Worker
   ```
2. Copy `.env.example` to `.env` and fill in the URL and the **write** token. `.env` is git-ignored. Never commit tokens or paste them in chat.
3. `npm install`
4. In GitHub: Settings → Secrets and variables → Actions → add `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (the **write** token).
5. Deploy the API (below).

## The loader: `npm run fetch`

| Command | What it does |
|---|---|
| `npm run fetch` | Loads the last 5 days up to today (IST). This is what the daily job runs. |
| `npm run fetch -- 2024-01-01 2024-12-31` | Loads a date range (a backfill). |
| `npm run fetch -- 2026-11-25 --force` | Reloads days even if already marked `ok`. |
| `npm run fetch -- 2026-11-18 2026-11-25 --dry` | Downloads and parses only, writes nothing. Needs no `.env`. |
| `npm test` | Parser tests (stocks and NPS). |

For each weekday in the range it:
1. Skips the day if `job_runs` already says `ok` (this saves write quota, so re-running is safe).
2. Downloads that day's file from NSE (up to 3 tries). A 404 means holiday or not yet published, so it records `skipped` and moves on.
3. Keeps the equity series, converts prices to paise, and inserts with `INSERT OR IGNORE`, so a repeat never duplicates a row.
4. Records `ok` with the row count, or `failed` with the error.
5. Waits 300 ms between days to be polite to NSE.

If any day failed, it exits with an error, which turns the GitHub run red.

## The GitHub Action: `daily.yml`

- **When:** 19:00 IST (13:30 UTC), Monday to Friday. NSE publishes the file after the market closes. You can also start it by hand: Actions → Daily prices → Run workflow.
- **What:** checks out the repo, installs dependencies, runs `npm run fetch` with the secrets.
- **Self-healing:** the default window is the last 5 days, so a missed run or a late file is picked up the next day. Only an outage longer than 5 days needs a manual catch-up (`npm run fetch -- <from> <to>`).
- **Failure:** GitHub emails you when a run fails. Check `job_runs` for the reason.
- **Limits to know:** GitHub may delay scheduled runs by several minutes, and it **disables scheduled workflows after 60 days with no repository activity**. If prices stop updating, open the Actions tab and re-enable it.

## The Worker / API: `api/`

A Cloudflare Worker, a small program Cloudflare runs for free. It only reads from Turso and never writes. Live at `https://fin-balance-api.fin-balance-api.workers.dev`.

Every request needs an `x-api-key` header. Anything else returns 401, and non-GET returns 405.

| Endpoint | Returns | Limits |
|---|---|---|
| `/status` | `{lastOkDate}`, the latest day loaded | |
| `/symbols?q=reli` | Up to 20 matches on symbol or name | `q` needs 2+ characters |
| `/prices/latest?symbols=TCS,INFY` | Latest row per stock plus `prevClose` (for day change). Unknown symbols are omitted. | 100 symbols |
| `/prices/history?symbol=TCS&from=2025-01-01&to=2025-12-31` | Daily rows, oldest first | 3,000 rows. `from`/`to` optional. |
| `/prices/since?symbols=TCS,INFY&date=2026-11-18` | Rows after a date, for the app's incremental sync | 100 symbols, 3,000 rows each |

Notes:
- Symbols must be uppercase letters, digits, `&` or `-`. Bad input returns 400.
- Responses are cached for 5 minutes. Prices only change once a day.
- Every query uses the `(symbol, date)` key, so rows read stay small. Don't add a date-only query: it would scan the whole table.
- Errors return a generic `server error`, never details.

### Deploy / update (from `api/`)

```bash
npm install
npx wrangler login                          # opens a browser
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN    # the READ-ONLY token
npx wrangler secret put API_KEY             # long random string: openssl rand -hex 32
npx wrangler deploy
```

Wrangler is Cloudflare's command-line tool. To update after changing the code, run `npx wrangler deploy` again. To rotate the key, re-run `wrangler secret put API_KEY` and update the app.

Local run: copy `api/.dev.vars.example` to `api/.dev.vars`, fill it in, `npm run dev`. `npm test` (in `api/`) checks every endpoint against the real database using `../.env`.

## Free-plan limits and what we use

| Limit | Free plan | Notes |
|---|---|---|
| Turso storage | 5 GB | About 0.5 GB used (10M rows) |
| Turso rows written | 10M / month | **Hit during the 2000-2023 backfill.** The daily job needs only ~3,400 a day (~75k a month). |
| Turso rows read | 500M / month | Queries are key-based, so usage is tiny |
| Cloudflare Worker | ~100,000 requests / day | Far above what the app needs |

Planning a large backfill: a trading day writes about 800 to 2,300 rows depending on the year (about 8M rows for 2000-2023). Check "Rows Written" on the Turso dashboard first, and split big loads across billing months. At the limit, writes stop until the reset, but reads (the API) keep working.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Daily run red, writes rejected | Monthly write quota used up. Wait for the reset, then run a catch-up: `npm run fetch -- <from> <to>` |
| Day shows `skipped` | NSE had no file: holiday, or published after the run. It is retried automatically for 5 days. |
| Day shows `failed` | See the `message` in `job_runs`. Re-run the same command; it retries only missing days. |
| NSE returns 403 or blocks | Retry later. Don't lower the 300 ms delay. |
| API returns `unauthorized` | Wrong or missing `x-api-key`, or the stored `API_KEY` secret differs. Re-run `wrangler secret put API_KEY`. |
| API returns `server error` | Turso URL or read-only token secret is wrong or expired. Re-run `wrangler secret put`. |
| `curl` SSL handshake failure right after the first deploy | The new `workers.dev` certificate needs a few minutes. |
| Prices stopped updating | Check the Actions tab (60-day inactivity disable), then `job_runs` for failures. |

Useful checks:
```bash
turso db shell fin-balance "SELECT MIN(date), MAX(date), COUNT(*) FROM prices;"
turso db shell fin-balance "SELECT status, COUNT(*) FROM job_runs GROUP BY status;"
turso db shell fin-balance "SELECT * FROM job_runs WHERE status = 'failed';"
turso db shell fin-balance "SELECT substr(date,1,4) y, SUM(status='ok') ok, SUM(status='skipped') skipped FROM job_runs GROUP BY 1;"
```
Avoid `COUNT(*)` on `prices` often: it reads every row (10M).

## Security

- The write token lives only in GitHub Secrets and your local `.env`. The read-only token and `API_KEY` live only in Cloudflare secrets.
- The API key will end up in the FinBalance app, so treat it as a soft lock: it stops casual use, not a determined user. It only exposes public price data, and the Worker can't write.
- Rotate: `turso db tokens invalidate` / create new tokens, then update the secrets above.
- Check NSE's terms before republishing this data to other people. This setup is meant for personal use.

## Not done yet

- Stocks inside the FinBalance app (holdings, sync, Assets screen). On hold.
- Split and bonus adjustment (`corporate_actions` is empty).
- Data before 2000 (files exist back to 1998).
- BSE-only stocks.
