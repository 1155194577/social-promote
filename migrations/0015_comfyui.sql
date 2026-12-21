ALTER TABLE agent_api_keys ADD COLUMN scope TEXT NOT NULL DEFAULT 'agent' CHECK (scope IN ('agent', 'comfyui'));

CREATE TABLE comfyui_rate_limits (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  window_id INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, action)
);
