-- Daily D1 usage from Cloudflare's analytics API (src/worker/lib/d1-usage.ts,
-- written by the daily cron). One row per UTC day.
CREATE TABLE IF NOT EXISTS d1_usage_daily (
  date TEXT PRIMARY KEY,        -- YYYY-MM-DD (UTC)
  read_queries INTEGER NOT NULL,
  write_queries INTEGER NOT NULL,
  rows_read INTEGER NOT NULL,
  rows_written INTEGER NOT NULL,
  batch_ms_p50 REAL,
  batch_ms_p90 REAL,
  size_bytes INTEGER,           -- database size when the row was recorded
  recorded_at INTEGER NOT NULL  -- ms
);
