-- Northstar Portfolio — complete D1 schema
-- Run once on a new D1 database:
--   wrangler d1 execute <DB_NAME> --remote --file=schema.sql
--
-- The Worker's ensure*Db helpers in worker/db.js also keep existing databases
-- up to date on first request.

-- ---- Auth & users ----

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  is_admin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  first_at TEXT NOT NULL
);

-- ---- User portfolios, settings & caches ----

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  pcs REAL,
  price REAL,
  amount REAL,
  fee REAL,
  total REAL,
  note TEXT NOT NULL DEFAULT '',
  chain_id TEXT,
  split_date TEXT DEFAULT '',
  split_factor REAL,
  split_shares REAL,
  split_total REAL,
  split_approved INTEGER DEFAULT 0,
  dividend_quantity REAL,
  from_id TEXT DEFAULT '',
  is_separate INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, date);

CREATE TABLE IF NOT EXISTS tr_portfolio_rows (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  buy_date TEXT NOT NULL,
  sell_date TEXT NOT NULL DEFAULT '',
  quantity REAL,
  sell_quantity REAL,
  split_factor_applied REAL DEFAULT 1,
  buy_total REAL,
  sell_total REAL,
  note TEXT NOT NULL DEFAULT '',
  split_date TEXT DEFAULT '',
  split_factor REAL,
  split_quantity REAL,
  split_buy_total REAL,
  split_approved INTEGER DEFAULT 0,
  dividend_quantity REAL,
  group_id TEXT DEFAULT '',
  is_separate INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tr_portfolio_user_date
  ON tr_portfolio_rows(user_id, sell_date, buy_date);

CREATE TABLE IF NOT EXISTS crypto_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  quantity REAL NOT NULL,
  total REAL NOT NULL,
  price REAL,
  chain_id TEXT,
  from_id TEXT DEFAULT '',
  is_separate INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_crypto_transactions_user_date
  ON crypto_transactions(user_id, date);

CREATE TABLE IF NOT EXISTS cash_flow_movements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cash_flow_user_date
  ON cash_flow_movements(user_id, date);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS calculated_cache (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ---- Shared market data & caches ----

CREATE TABLE IF NOT EXISTS market_data_points (
  series TEXT NOT NULL,
  date TEXT NOT NULL,
  rate REAL NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (series, date)
);

CREATE TABLE IF NOT EXISTS market_candles (
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (symbol, date)
);

CREATE INDEX IF NOT EXISTS idx_market_candles_symbol_date
  ON market_candles(symbol, date);

CREATE TABLE IF NOT EXISTS market_candle_years (
  symbol TEXT NOT NULL,
  year INTEGER NOT NULL,
  candles TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (symbol, year)
);

CREATE TABLE IF NOT EXISTS market_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS market_splits (
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  factor REAL NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL DEFAULT 'split',
  label TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (symbol, date)
);

CREATE INDEX IF NOT EXISTS idx_market_splits_symbol_date
  ON market_splits(symbol, date);
