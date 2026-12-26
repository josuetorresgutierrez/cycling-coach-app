CREATE TABLE IF NOT EXISTS approved_plan_copy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL CHECK (json_valid(body)),
  copied_at TEXT NOT NULL
);
