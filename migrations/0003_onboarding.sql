CREATE TABLE onboarding (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('skipped', 'completed')),
  preferences TEXT CHECK (preferences IS NULL OR json_valid(preferences)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (status <> 'completed' OR preferences IS NOT NULL)
);
