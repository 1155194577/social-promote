CREATE TABLE external_connectors (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  config_json TEXT NOT NULL,
  secret TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
