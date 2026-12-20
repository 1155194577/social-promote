ALTER TABLE publications ADD COLUMN published_at INTEGER;

UPDATE publications SET published_at = (
  SELECT MIN(publications.created_at, q.started_at) FROM queue q
  WHERE q.id = publications.id AND q.status = 'published'
) WHERE oauth_account IS NOT NULL;

CREATE INDEX publications_posting_window ON publications(post_id, variant, published_at) WHERE published_at IS NOT NULL;
CREATE INDEX clicks_visitor_time ON clicks(visitor, created_at) WHERE visitor IS NOT NULL;

ALTER TABLE leads ADD COLUMN target_country TEXT;

CREATE TABLE decision_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  threshold REAL NOT NULL CHECK (threshold BETWEEN 0.5 AND 1)
);

CREATE TABLE decision_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  deal_value INTEGER NOT NULL,
  result TEXT NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN ('auto_queued', 'human_escalation')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX decision_tickets_inbox ON decision_tickets(user_id, created_at DESC, id DESC);
