CREATE TABLE experiments (
  post_id TEXT PRIMARY KEY REFERENCES posts(id),
  code TEXT NOT NULL UNIQUE,
  hook TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
);
CREATE TRIGGER experiment_code_unique BEFORE INSERT ON experiments WHEN EXISTS (SELECT 1 FROM posts WHERE code = NEW.code)
BEGIN SELECT RAISE(ABORT, 'Tracked link already exists'); END;
CREATE TRIGGER original_code_unique BEFORE INSERT ON posts WHEN EXISTS (SELECT 1 FROM experiments WHERE code = NEW.code)
BEGIN SELECT RAISE(ABORT, 'Tracked link already exists'); END;

ALTER TABLE clicks ADD COLUMN variant TEXT NOT NULL DEFAULT 'A' CHECK (variant IN ('A', 'B'));
ALTER TABLE clicks ADD COLUMN link_code TEXT;
ALTER TABLE clicks ADD COLUMN platform TEXT;
ALTER TABLE clicks ADD COLUMN campaign_tag TEXT;
ALTER TABLE clicks ADD COLUMN country TEXT;
ALTER TABLE clicks ADD COLUMN region TEXT;
ALTER TABLE clicks ADD COLUMN city TEXT;
ALTER TABLE clicks ADD COLUMN device TEXT;
ALTER TABLE clicks ADD COLUMN os TEXT;
ALTER TABLE clicks ADD COLUMN browser TEXT;
ALTER TABLE clicks ADD COLUMN visitor TEXT;
ALTER TABLE clicks ADD COLUMN event_token TEXT;
CREATE UNIQUE INDEX clicks_event_token ON clicks(event_token) WHERE event_token IS NOT NULL;
CREATE INDEX clicks_post_variant_visitor ON clicks(post_id, variant, visitor);

CREATE TABLE conversion_keys (
  campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
  secret TEXT NOT NULL
);
CREATE TABLE conversions (
  click_id INTEGER PRIMARY KEY REFERENCES clicks(id),
  source TEXT NOT NULL CHECK (source IN ('pixel', 'webhook')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE queue ADD COLUMN variant TEXT NOT NULL DEFAULT 'A' CHECK (variant IN ('A', 'B'));
DROP INDEX queue_pending_post;
CREATE UNIQUE INDEX queue_pending_post ON queue(user_id, post_id, variant) WHERE status IN ('queued', 'processing');

CREATE TABLE analytics_connections (
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  token TEXT NOT NULL,
  PRIMARY KEY (user_id, platform)
);

CREATE TABLE publications (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  variant TEXT NOT NULL CHECK (variant IN ('A', 'B')),
  external_id TEXT,
  oauth_account TEXT,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  views INTEGER,
  source TEXT CHECK (source IN ('manual', 'api')),
  sync_status TEXT NOT NULL DEFAULT 'not_synced',
  checked_at INTEGER,
  updated_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX publications_remote ON publications(post_id, variant, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX publications_post ON publications(post_id, variant);
CREATE INDEX publications_sync ON publications(checked_at) WHERE external_id IS NOT NULL;

CREATE TABLE engagement_comments (
  publication_id TEXT NOT NULL REFERENCES publications(id),
  id TEXT NOT NULL,
  parent_id TEXT,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  source TEXT NOT NULL CHECK (source IN ('manual', 'api')),
  PRIMARY KEY (publication_id, source, id)
);
CREATE INDEX engagement_comments_recent ON engagement_comments(created_at DESC);

INSERT OR IGNORE INTO publications (id, post_id, variant, external_id, oauth_account)
SELECT id, post_id, variant, external_id, account_id FROM queue WHERE status = 'published' AND external_id IS NOT NULL;
