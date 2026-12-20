CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  campaign_id TEXT REFERENCES campaigns(id),
  post_id TEXT REFERENCES posts(id),
  click_id INTEGER REFERENCES clicks(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  platform TEXT,
  variant TEXT CHECK (variant IN ('A', 'B')),
  utm_content TEXT,
  country TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('webhook', 'form', 'manual')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX leads_owner ON leads(user_id, created_at);
CREATE INDEX leads_campaign ON leads(campaign_id);
CREATE INDEX leads_click ON leads(click_id);

CREATE TABLE deals (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'qualified', 'won', 'lost')),
  value_cents INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  notes TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX deals_owner_stage ON deals(user_id, stage);
CREATE INDEX deals_lead ON deals(lead_id);
