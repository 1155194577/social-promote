CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'beta' CHECK (plan IN ('beta', 'starter', 'pro', 'growth')),
  plan_override TEXT CHECK (plan_override IN ('beta', 'starter', 'pro', 'growth')),
  credits INTEGER NOT NULL CHECK (credits >= 0),
  generation_limit INTEGER CHECK (generation_limit >= 0),
  publishing_limit INTEGER CHECK (publishing_limit >= 0),
  stripe_customer TEXT UNIQUE,
  stripe_subscription TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value >= 0)
);
INSERT INTO settings (key, value) VALUES ('beta_credits', 50);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE usage (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('generation', 'publishing', 'grant', 'adjustment')),
  month TEXT NOT NULL,
  quota INTEGER,
  credit_delta INTEGER NOT NULL,
  actor_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX usage_month ON usage(user_id, month, kind);
CREATE TRIGGER enforce_usage BEFORE INSERT ON usage BEGIN
  SELECT CASE WHEN NEW.quota IS NOT NULL AND
    (SELECT COUNT(*) FROM usage WHERE user_id = NEW.user_id AND month = NEW.month AND kind = NEW.kind) >= NEW.quota
    THEN RAISE(ABORT, 'quota_exhausted') END;
  SELECT CASE WHEN (SELECT credits FROM users WHERE id = NEW.user_id) + NEW.credit_delta < 0
    THEN RAISE(ABORT, 'credits_exhausted') END;
END;
CREATE TRIGGER apply_usage AFTER INSERT ON usage BEGIN
  UPDATE users SET credits = credits + NEW.credit_delta WHERE id = NEW.user_id;
END;
CREATE TRIGGER refund_usage AFTER DELETE ON usage BEGIN
  UPDATE users SET credits = credits - OLD.credit_delta WHERE id = OLD.user_id;
END;

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX campaigns_owner ON campaigns(user_id, created_at);
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  platform TEXT NOT NULL,
  hook TEXT NOT NULL,
  body TEXT NOT NULL,
  hashtags TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  UNIQUE (campaign_id, platform)
);
CREATE TABLE clicks (
  id INTEGER PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  referrer TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX clicks_post ON clicks(post_id);

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE connections (
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  account_id TEXT NOT NULL,
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, platform)
);

CREATE TABLE queue (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  post_id TEXT NOT NULL REFERENCES posts(id),
  account_id TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'published', 'failed', 'cancelled')),
  started_at INTEGER,
  external_id TEXT,
  error TEXT
);
CREATE INDEX queue_ready ON queue(status, scheduled_at);
CREATE INDEX queue_owner ON queue(user_id, scheduled_at);
CREATE UNIQUE INDEX queue_pending_post ON queue(user_id, post_id) WHERE status IN ('queued', 'processing');

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  customer_id TEXT NOT NULL
);
CREATE INDEX stripe_events_customer ON stripe_events(customer_id, created);
