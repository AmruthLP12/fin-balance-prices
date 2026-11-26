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
