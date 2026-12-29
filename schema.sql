CREATE TABLE IF NOT EXISTS symbols (
  symbol   TEXT PRIMARY KEY,
  exchange TEXT NOT NULL,
  name     TEXT,
  isin     TEXT,
  active   INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS prices (
  symbol TEXT NOT NULL,
  date   TEXT NOT NULL,
  open   INTEGER,
  high   INTEGER,
  low    INTEGER,
  close  INTEGER NOT NULL,
  volume INTEGER,
  PRIMARY KEY (symbol, date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS corporate_actions (
  symbol TEXT NOT NULL,
  date   TEXT NOT NULL,
  kind   TEXT NOT NULL,
  ratio  REAL,
  PRIMARY KEY (symbol, date, kind)
);
CREATE TABLE IF NOT EXISTS job_runs (
  date         TEXT PRIMARY KEY,
  status       TEXT,
  rows_written INTEGER,
  message      TEXT
);
CREATE TABLE IF NOT EXISTS bse_runs (
  date         TEXT PRIMARY KEY,
  status       TEXT,
  rows_written INTEGER,
  message      TEXT
);
CREATE TABLE IF NOT EXISTS nps_schemes (
  code     TEXT PRIMARY KEY,
  pfm_code TEXT,
  pfm_name TEXT,
  name     TEXT
);
-- One NAV per scheme per day per source ('official' = NPS CRA file, 'trust' = NPS Trust
-- report, 'npsnav' = npsnav.in).
-- nav is integer micro-rupees: 51.7386 -> 51738600.
CREATE TABLE IF NOT EXISTS nps_nav (
  source TEXT NOT NULL,
  code   TEXT NOT NULL,
  date   TEXT NOT NULL,
  nav    INTEGER NOT NULL,
  PRIMARY KEY (code, date, source)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS nps_runs (
  date         TEXT PRIMARY KEY,
  status       TEXT,
  rows_written INTEGER,
  message      TEXT
);
-- Per day: how the two sources compare.
CREATE TABLE IF NOT EXISTS nps_compare (
  date          TEXT PRIMARY KEY,
  official      INTEGER,
  npsnav        INTEGER,
  both          INTEGER,
  matched       INTEGER,
  mismatched    INTEGER,
  only_official INTEGER,
  only_npsnav   INTEGER,
  checked_at    TEXT
);
-- The schemes that differ or are missing on one side, per day.
CREATE TABLE IF NOT EXISTS nps_diffs (
  date     TEXT NOT NULL,
  code     TEXT NOT NULL,
  official INTEGER,
  npsnav   INTEGER,
  PRIMARY KEY (date, code)
) WITHOUT ROWID;

-- Per day: official file vs NPS Trust (same shape as nps_compare; npsnav column = trust).
CREATE TABLE IF NOT EXISTS nps_trust_compare (
  date          TEXT PRIMARY KEY,
  official      INTEGER,
  trust         INTEGER,
  both          INTEGER,
  matched       INTEGER,
  mismatched    INTEGER,
  only_official INTEGER,
  only_trust    INTEGER,
  checked_at    TEXT
);
-- Which schemes have had their full NPS Trust history loaded (so a backfill can resume).
CREATE TABLE IF NOT EXISTS nps_backfill (
  code    TEXT PRIMARY KEY,
  rows    INTEGER,
  oldest  TEXT,
  done_at TEXT
);
-- Latest NAV of every mutual fund scheme (AMFI's daily file). nav is rupees as published.
CREATE TABLE IF NOT EXISTS mf_nav (
  code INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  nav  TEXT NOT NULL
);
-- Past NAVs, one per scheme per day; mf_backfill remembers the months already loaded.
CREATE TABLE IF NOT EXISTS mf_history (
  code INTEGER NOT NULL,
  date TEXT NOT NULL,
  nav  TEXT NOT NULL,
  PRIMARY KEY (code, date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS mf_backfill (
  month   TEXT PRIMARY KEY,
  rows    INTEGER,
  done_at TEXT
);
