CREATE TABLE product_faq (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL
);
CREATE INDEX product_faq_campaign ON product_faq(campaign_id, id);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('form', 'comment', 'dm')),
  platform TEXT,
  author TEXT NOT NULL,
  email TEXT,
  message TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'support' CHECK (category IN ('sales', 'support', 'bug', 'billing')),
  urgency TEXT NOT NULL DEFAULT 'normal' CHECK (urgency IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'escalated', 'resolved')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  due_at INTEGER NOT NULL DEFAULT (unixepoch() + 86400),
  resolved_at INTEGER,
  handoff TEXT,
  draft TEXT,
  sent_at INTEGER,
  sending INTEGER NOT NULL DEFAULT 0,
  publication_id TEXT REFERENCES publications(id),
  remote_comment_id TEXT
);
CREATE INDEX support_queue ON support_tickets(campaign_id, status, due_at, id);

ALTER TABLE engagement_comments ADD COLUMN author_id TEXT;

CREATE TRIGGER support_import_comment AFTER INSERT ON engagement_comments BEGIN
  INSERT OR IGNORE INTO support_tickets
    (id, campaign_id, source, platform, author, message, created_at, updated_at, due_at, publication_id, remote_comment_id)
  SELECT 'comment:' || NEW.publication_id || ':' || NEW.source || ':' || NEW.id, p.campaign_id, 'comment', p.platform,
    NEW.author, NEW.body, NEW.created_at, NEW.created_at, NEW.created_at + 86400, s.id,
    CASE WHEN NEW.source = 'api' THEN NEW.id END
  FROM publications s JOIN posts p ON p.id = s.post_id JOIN campaigns c ON c.id = p.campaign_id
  WHERE s.id = NEW.publication_id AND NEW.body <> ''
    AND NOT (NEW.source = 'api' AND p.platform = 'x' AND NEW.author_id IS NOT NULL AND (
      NEW.author_id IS s.oauth_account OR EXISTS (SELECT 1 FROM connections a
        WHERE a.user_id = c.user_id AND a.platform = 'x' AND a.account_id = NEW.author_id)
    ))
    AND NOT EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = 'comment:' || NEW.publication_id || ':' || NEW.source || ':' || NEW.id);
  UPDATE support_tickets SET message = NEW.body, draft = NULL, updated_at = unixepoch()
  WHERE id = 'comment:' || NEW.publication_id || ':' || NEW.source || ':' || NEW.id
    AND NEW.source = 'api' AND NEW.body <> '' AND message <> NEW.body;
END;

INSERT OR IGNORE INTO support_tickets
  (id, campaign_id, source, platform, author, message, created_at, updated_at, due_at, publication_id, remote_comment_id)
SELECT 'comment:' || m.publication_id || ':' || m.source || ':' || m.id, p.campaign_id, 'comment', p.platform,
  m.author, m.body, m.created_at, m.created_at, m.created_at + 86400, s.id, CASE WHEN m.source = 'api' THEN m.id END
FROM engagement_comments m JOIN publications s ON s.id = m.publication_id JOIN posts p ON p.id = s.post_id WHERE m.body <> '';
