-- Command Center v3.0 persistent tool settings (all 6 bots + baseline marker)
CREATE TABLE IF NOT EXISTS tool_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
