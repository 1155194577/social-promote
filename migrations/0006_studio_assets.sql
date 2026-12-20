CREATE TABLE studio_assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  cta TEXT NOT NULL DEFAULT '',
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('sample', 'glb', 'gltf', 'stl', 'image')),
  aspect_ratio TEXT NOT NULL CHECK (aspect_ratio IN ('9:16', '16:9', '1:1')),
  lighting_preset TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  share_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX studio_assets_owner ON studio_assets(user_id, created_at);
CREATE INDEX studio_assets_campaign ON studio_assets(campaign_id);

CREATE TABLE studio_video_parts (
  asset_id TEXT NOT NULL REFERENCES studio_assets(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (asset_id, part)
);
