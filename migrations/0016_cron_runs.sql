-- Migration 0016: distributed cron lock table
-- One row per (job, run_key). INSERT OR IGNORE is the atomic lock:
-- changes === 0 means this tick/day/cell is already running or finished.
CREATE TABLE IF NOT EXISTS cron_runs (
  job TEXT NOT NULL,
  run_key TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  details TEXT,
  PRIMARY KEY (job, run_key)
);

CREATE INDEX IF NOT EXISTS idx_cron_runs_finished_at ON cron_runs(finished_at);