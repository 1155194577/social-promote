CREATE TABLE studio_assets_next (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  cta TEXT NOT NULL DEFAULT '',
  asset_kind TEXT NOT NULL CHECK (asset_kind IN ('sample', 'glb', 'gltf', 'stl', 'usdz', 'image')),
  aspect_ratio TEXT NOT NULL CHECK (aspect_ratio IN ('9:16', '16:9', '1:1')),
  lighting_preset TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  share_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO studio_assets_next
  (rowid, id, user_id, campaign_id, title, cta, asset_kind, aspect_ratio, lighting_preset, mime_type, duration_ms, share_code, created_at)
SELECT rowid, id, user_id, campaign_id, title, cta, asset_kind, aspect_ratio, lighting_preset, mime_type, duration_ms, share_code, created_at
FROM studio_assets;

CREATE TABLE studio_video_parts_next (
  asset_id TEXT NOT NULL REFERENCES studio_assets_next(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (asset_id, part)
);
INSERT INTO studio_video_parts_next (asset_id, part, bytes)
SELECT asset_id, part, bytes FROM studio_video_parts;

DROP TABLE studio_video_parts;
DROP TABLE studio_assets;
ALTER TABLE studio_assets_next RENAME TO studio_assets;
ALTER TABLE studio_video_parts_next RENAME TO studio_video_parts;
CREATE INDEX studio_assets_owner ON studio_assets(user_id, created_at);
CREATE INDEX studio_assets_campaign ON studio_assets(campaign_id);
