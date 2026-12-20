CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('video', 'model3d', 'image', 'other')),
  mime_type TEXT NOT NULL,
  file_ext TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL,
  share_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX assets_user_created ON assets(user_id, created_at);
CREATE INDEX assets_campaign ON assets(campaign_id);

CREATE TABLE asset_parts (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (asset_id, part)
);

ALTER TABLE posts ADD COLUMN asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL;
CREATE INDEX posts_asset ON posts(asset_id);

ALTER TABLE queue ADD COLUMN media_ref TEXT;
ALTER TABLE queue ADD COLUMN media_poll_after INTEGER;
ALTER TABLE queue ADD COLUMN media_attempts INTEGER NOT NULL DEFAULT 0;
