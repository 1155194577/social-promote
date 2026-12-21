import type { Pool } from "pg";
import { inTransaction } from "./postgres-d1.ts";

// Postgres equivalent of the D1 migrations through 0010_brand_dna.
const initialSchema = `
CREATE TABLE users (
  rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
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
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value >= 0)
);
INSERT INTO settings (key, value) VALUES ('beta_credits', 50);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL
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
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX usage_month ON usage(user_id, month, kind);

CREATE FUNCTION enforce_usage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE balance integer;
BEGIN
  SELECT credits INTO balance FROM users WHERE id = NEW.user_id FOR NO KEY UPDATE;
  IF NEW.quota IS NOT NULL AND
    (SELECT COUNT(*) FROM usage WHERE user_id = NEW.user_id AND month = NEW.month AND kind = NEW.kind) >= NEW.quota THEN
    RAISE EXCEPTION 'quota_exhausted';
  END IF;
  IF balance + NEW.credit_delta < 0 THEN
    RAISE EXCEPTION 'credits_exhausted';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION apply_usage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users SET credits = credits + NEW.credit_delta WHERE id = NEW.user_id;
  RETURN NEW;
END;
$$;

CREATE FUNCTION refund_usage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users SET credits = credits - OLD.credit_delta WHERE id = OLD.user_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER enforce_usage BEFORE INSERT ON usage FOR EACH ROW EXECUTE FUNCTION enforce_usage();

CREATE TRIGGER apply_usage AFTER INSERT ON usage FOR EACH ROW EXECUTE FUNCTION apply_usage();

CREATE TRIGGER refund_usage AFTER DELETE ON usage FOR EACH ROW EXECUTE FUNCTION refund_usage();

CREATE TABLE campaigns (
  rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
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
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  referrer TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX clicks_post ON clicks(post_id);

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE connections (
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  account_id TEXT NOT NULL,
  token TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, platform)
);

CREATE TABLE queue (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  post_id TEXT NOT NULL REFERENCES posts(id),
  account_id TEXT NOT NULL,
  scheduled_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'published', 'failed', 'cancelled')),
  started_at BIGINT,
  external_id TEXT,
  error TEXT
);

CREATE INDEX queue_ready ON queue(status, scheduled_at);

CREATE INDEX queue_owner ON queue(user_id, scheduled_at);

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  created BIGINT NOT NULL,
  customer_id TEXT NOT NULL
);

CREATE INDEX stripe_events_customer ON stripe_events(customer_id, created);

ALTER TABLE users ADD COLUMN admin_provisioned INTEGER NOT NULL DEFAULT 0 CHECK (admin_provisioned IN (0, 1));

CREATE TABLE onboarding (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('skipped', 'completed')),
  preferences TEXT CHECK (preferences IS NULL OR (preferences::json IS NOT NULL)),
  updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  CHECK (status <> 'completed' OR preferences IS NOT NULL)
);

ALTER TABLE users ADD COLUMN checkout_attempt INTEGER NOT NULL DEFAULT 0;

CREATE TABLE agent_api_keys (
  rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  suffix TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX agent_api_keys_owner ON agent_api_keys(user_id, created_at);

CREATE TABLE experiments (
  post_id TEXT PRIMARY KEY REFERENCES posts(id),
  code TEXT NOT NULL UNIQUE,
  hook TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS'))
);

CREATE FUNCTION tracked_code_unique() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(120047101, hashtext(NEW.code));
  IF (TG_TABLE_NAME = 'experiments' AND EXISTS (SELECT 1 FROM posts WHERE code = NEW.code)) OR
     (TG_TABLE_NAME = 'posts' AND EXISTS (SELECT 1 FROM experiments WHERE code = NEW.code)) THEN
    RAISE EXCEPTION 'Tracked link already exists';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER experiment_code_unique BEFORE INSERT ON experiments FOR EACH ROW EXECUTE FUNCTION tracked_code_unique();

CREATE TRIGGER original_code_unique BEFORE INSERT ON posts FOR EACH ROW EXECUTE FUNCTION tracked_code_unique();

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
  click_id BIGINT PRIMARY KEY REFERENCES clicks(id),
  source TEXT NOT NULL CHECK (source IN ('pixel', 'webhook')),
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

ALTER TABLE queue ADD COLUMN variant TEXT NOT NULL DEFAULT 'A' CHECK (variant IN ('A', 'B'));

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
  likes BIGINT,
  comments BIGINT,
  shares BIGINT,
  views BIGINT,
  source TEXT CHECK (source IN ('manual', 'api')),
  sync_status TEXT NOT NULL DEFAULT 'not_synced',
  checked_at BIGINT,
  updated_at BIGINT,
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW())))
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
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW()))),
  source TEXT NOT NULL CHECK (source IN ('manual', 'api')),
  PRIMARY KEY (publication_id, source, id)
);

CREATE INDEX engagement_comments_recent ON engagement_comments(created_at DESC);

CREATE TABLE studio_assets (
  rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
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
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX studio_assets_owner ON studio_assets(user_id, created_at);

CREATE INDEX studio_assets_campaign ON studio_assets(campaign_id);

CREATE TABLE studio_video_parts (
  asset_id TEXT NOT NULL REFERENCES studio_assets(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BYTEA NOT NULL,
  PRIMARY KEY (asset_id, part)
);

ALTER TABLE users ADD COLUMN google_sub TEXT;

CREATE UNIQUE INDEX users_google_sub ON users(google_sub);

CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  campaign_id TEXT REFERENCES campaigns(id),
  post_id TEXT REFERENCES posts(id),
  click_id BIGINT REFERENCES clicks(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  platform TEXT,
  variant TEXT CHECK (variant IN ('A', 'B')),
  utm_content TEXT,
  country TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('webhook', 'form', 'manual')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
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
  value_cents BIGINT NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  notes TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  updated_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);

CREATE INDEX deals_owner_stage ON deals(user_id, stage);

CREATE INDEX deals_lead ON deals(lead_id);

CREATE TABLE brand_dna (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  consent_at BIGINT NOT NULL,
  website TEXT NOT NULL,
  socials TEXT NOT NULL,
  profile TEXT NOT NULL,
  unavailable TEXT NOT NULL,
  synthesis TEXT NOT NULL CHECK (synthesis IN ('ai', 'fallback', 'edited'))
);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE experiments ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversion_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE engagement_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio_video_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE brand_dna ENABLE ROW LEVEL SECURITY;
`;

const sitePagesSchema = `
CREATE TABLE site_pages (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('landing', 'blog')),
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  template_id TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  content_markdown TEXT NOT NULL DEFAULT '',
  sections_json TEXT NOT NULL DEFAULT '[]',
  hero_image_url TEXT NOT NULL DEFAULT '',
  cta_label TEXT NOT NULL DEFAULT '',
  cta_url TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  og_image_url TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (kind, slug)
);
CREATE INDEX site_pages_owner ON site_pages(user_id, updated_at DESC);
ALTER TABLE site_pages ENABLE ROW LEVEL SECURITY;
`;

const bootstraps = new WeakMap<Pool, Promise<void>>();
const decisionSchema = `
ALTER TABLE publications ADD COLUMN published_at BIGINT;
UPDATE publications SET published_at = (
  SELECT CASE WHEN q.started_at IS NOT NULL THEN LEAST(publications.created_at, q.started_at) END
  FROM queue q WHERE q.id = publications.id AND q.status = 'published'
) WHERE oauth_account IS NOT NULL;

CREATE INDEX publications_posting_window ON publications(post_id, variant, published_at) WHERE published_at IS NOT NULL;
CREATE INDEX clicks_visitor_time ON clicks(visitor, created_at) WHERE visitor IS NOT NULL;

ALTER TABLE leads ADD COLUMN target_country TEXT;

CREATE TABLE decision_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  threshold DOUBLE PRECISION NOT NULL CHECK (threshold BETWEEN 0.5 AND 1)
);
CREATE TABLE decision_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  deal_value INTEGER NOT NULL,
  result TEXT NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN ('auto_queued', 'human_escalation')),
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW())))
);
CREATE INDEX decision_tickets_inbox ON decision_tickets(user_id, created_at DESC, id DESC);

ALTER TABLE decision_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_tickets ENABLE ROW LEVEL SECURITY;
`;

const tutorialSchema = `
ALTER TABLE users ADD COLUMN tutorial_seen INTEGER NOT NULL DEFAULT 0 CHECK (tutorial_seen IN (0, 1));
UPDATE users SET tutorial_seen = 1;
`;

const deskSchema = `
CREATE TABLE evergreen_rules (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  metric TEXT NOT NULL CHECK (metric IN ('clicks', 'engagement', 'conversions')),
  minimum INTEGER NOT NULL CHECK (minimum >= 1),
  interval_days INTEGER NOT NULL CHECK (interval_days BETWEEN 1 AND 90),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_check BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW()))),
  last_scheduled_at BIGINT,
  reason TEXT,
  UNIQUE (campaign_id, platform)
);
CREATE INDEX evergreen_ready ON evergreen_rules(next_check, id) WHERE enabled = 1;

ALTER TABLE queue ADD COLUMN repost_hook TEXT;
ALTER TABLE queue ADD COLUMN evergreen_rule_id TEXT REFERENCES evergreen_rules(id) ON DELETE SET NULL;
CREATE INDEX queue_evergreen_history ON queue(evergreen_rule_id, scheduled_at DESC) WHERE evergreen_rule_id IS NOT NULL;
ALTER TABLE clicks ADD COLUMN repost_job_id TEXT REFERENCES queue(id);

CREATE FUNCTION check_evergreen_active() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.evergreen_rule_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM evergreen_rules WHERE id = NEW.evergreen_rule_id AND enabled = 1
  ) THEN
    RAISE EXCEPTION 'evergreen_inactive';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER evergreen_active BEFORE INSERT ON queue FOR EACH ROW EXECUTE FUNCTION check_evergreen_active();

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
  created_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW()))),
  updated_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW()))),
  due_at BIGINT NOT NULL DEFAULT (floor(extract(epoch FROM NOW())) + 86400),
  resolved_at BIGINT,
  handoff TEXT,
  draft TEXT,
  sent_at BIGINT,
  sending INTEGER NOT NULL DEFAULT 0,
  publication_id TEXT REFERENCES publications(id),
  remote_comment_id TEXT
);
CREATE INDEX support_queue ON support_tickets(campaign_id, status, due_at, id);

ALTER TABLE engagement_comments ADD COLUMN author_id TEXT;

CREATE FUNCTION import_support_comment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ticket_id TEXT := 'comment:' || NEW.publication_id || ':' || NEW.source || ':' || NEW.id;
BEGIN
  INSERT INTO support_tickets
    (id, campaign_id, source, platform, author, message, created_at, updated_at, due_at, publication_id, remote_comment_id)
  SELECT ticket_id, p.campaign_id, 'comment', p.platform, NEW.author, NEW.body, NEW.created_at, NEW.created_at,
    NEW.created_at + 86400, s.id, CASE WHEN NEW.source = 'api' THEN NEW.id END
  FROM publications s JOIN posts p ON p.id = s.post_id JOIN campaigns c ON c.id = p.campaign_id
  WHERE s.id = NEW.publication_id AND NEW.body <> ''
    AND NOT (NEW.source = 'api' AND p.platform = 'x' AND NEW.author_id IS NOT NULL AND (
      NEW.author_id IS NOT DISTINCT FROM s.oauth_account OR EXISTS (SELECT 1 FROM connections a
        WHERE a.user_id = c.user_id AND a.platform = 'x' AND a.account_id = NEW.author_id)
    ))
  ON CONFLICT (id) DO NOTHING;
  UPDATE support_tickets SET message = NEW.body, draft = NULL, updated_at = floor(extract(epoch FROM NOW()))
  WHERE id = ticket_id AND NEW.source = 'api' AND NEW.body <> '' AND message <> NEW.body;
  RETURN NEW;
END;
$$;
CREATE TRIGGER support_import_comment AFTER INSERT OR UPDATE ON engagement_comments FOR EACH ROW EXECUTE FUNCTION import_support_comment();

INSERT INTO support_tickets
  (id, campaign_id, source, platform, author, message, created_at, updated_at, due_at, publication_id, remote_comment_id)
SELECT 'comment:' || m.publication_id || ':' || m.source || ':' || m.id, p.campaign_id, 'comment', p.platform,
  m.author, m.body, m.created_at, m.created_at, m.created_at + 86400, s.id, CASE WHEN m.source = 'api' THEN m.id END
FROM engagement_comments m JOIN publications s ON s.id = m.publication_id JOIN posts p ON p.id = s.post_id WHERE m.body <> ''
ON CONFLICT (id) DO NOTHING;

ALTER TABLE evergreen_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_faq ENABLE ROW LEVEL SECURITY;
ALTER TABLE support_tickets ENABLE ROW LEVEL SECURITY;
`;

const assetSchema = `
CREATE TABLE assets (
  rowid BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('video', 'model3d', 'image', 'other')),
  mime_type TEXT NOT NULL,
  file_ext TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL,
  share_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
);
CREATE INDEX assets_user_created ON assets(user_id, created_at);
CREATE INDEX assets_campaign ON assets(campaign_id);

CREATE TABLE asset_parts (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  bytes BYTEA NOT NULL,
  PRIMARY KEY (asset_id, part)
);

ALTER TABLE posts ADD COLUMN asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL;
CREATE INDEX posts_asset ON posts(asset_id);

ALTER TABLE queue ADD COLUMN media_ref TEXT;
ALTER TABLE queue ADD COLUMN media_poll_after BIGINT;
ALTER TABLE queue ADD COLUMN media_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE asset_parts ENABLE ROW LEVEL SECURITY;
`;
const comfySchema = `
ALTER TABLE agent_api_keys ADD COLUMN scope TEXT NOT NULL DEFAULT 'agent' CHECK (scope IN ('agent', 'comfyui'));

CREATE TABLE comfyui_rate_limits (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  window_id INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, action)
);
ALTER TABLE comfyui_rate_limits ENABLE ROW LEVEL SECURITY;
`;
const connectorsSchema = `
CREATE TABLE external_connectors (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  config_json TEXT NOT NULL,
  secret TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
ALTER TABLE external_connectors ENABLE ROW LEVEL SECURITY;
`;

const promoReferralSchema = `
INSERT INTO settings (key, value) VALUES ('referral_credits', 10) ON CONFLICT (key) DO NOTHING;

ALTER TABLE users ADD COLUMN referral_code TEXT;
CREATE UNIQUE INDEX users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL;

CREATE TABLE promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redemptions_count INTEGER NOT NULL DEFAULT 0 CHECK (redemptions_count >= 0),
  expires_at BIGINT CHECK (expires_at IS NULL OR expires_at > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  CHECK (max_redemptions IS NULL OR redemptions_count <= max_redemptions)
);
CREATE INDEX promo_codes_active ON promo_codes(active, created_at);

CREATE TABLE promo_redemptions (
  id TEXT PRIMARY KEY,
  promo_id TEXT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  UNIQUE (promo_id, user_id)
);
CREATE INDEX promo_redemptions_user ON promo_redemptions(user_id, created_at);

CREATE FUNCTION apply_promo_redemption() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM promo_codes
  WHERE id = NEW.promo_id AND active = 1
    AND (max_redemptions IS NULL OR redemptions_count < max_redemptions)
    AND (expires_at IS NULL OR expires_at > floor(extract(epoch FROM NOW())))
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'promo_unavailable';
  END IF;
  UPDATE promo_codes SET redemptions_count = redemptions_count + 1 WHERE id = NEW.promo_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER apply_promo_redemption BEFORE INSERT ON promo_redemptions FOR EACH ROW EXECUTE FUNCTION apply_promo_redemption();

CREATE TABLE referrals (
  id TEXT PRIMARY KEY,
  referrer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  referrer_credits INTEGER NOT NULL CHECK (referrer_credits >= 0),
  referred_credits INTEGER NOT NULL CHECK (referred_credits >= 0),
  created_at TEXT NOT NULL DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  CHECK (referrer_user_id <> referred_user_id)
);
CREATE INDEX referrals_referrer ON referrals(referrer_user_id, created_at);

ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
`;
export function ensurePostgresSchema(pool: Pool): Promise<void> {
  const previous = bootstraps.get(pool);
  if (previous) return previous;
  const bootstrap = inTransaction(pool, async (client) => {
    await client.query("SET LOCAL search_path = public");
    await client.query("SELECT pg_advisory_xact_lock(120047100)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS social_promote_migrations (version integer PRIMARY KEY);
      ALTER TABLE social_promote_migrations ENABLE ROW LEVEL SECURITY;
    `);
    const { rows } = await client.query<{ version: number }>("SELECT version FROM social_promote_migrations");
    const applied = new Set(rows.map(({ version }) => version));
    if (!applied.has(1)) {
      await client.query(initialSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (1), (2)");
    } else if (!applied.has(2)) {
      await client.query(`
        ALTER TABLE publications ALTER COLUMN likes TYPE BIGINT, ALTER COLUMN comments TYPE BIGINT,
          ALTER COLUMN shares TYPE BIGINT, ALTER COLUMN views TYPE BIGINT;
        ALTER TABLE deals ALTER COLUMN value_cents TYPE BIGINT;
      `);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (2)");
    }
    if (!applied.has(3)) {
      await client.query(decisionSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (3)");
    }
    if (!applied.has(4)) {
      await client.query(tutorialSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (4)");
    }
    if (!applied.has(5)) {
      await client.query(assetSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (5)");
    }
    if (!applied.has(6)) {
      await client.query(deskSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (6)");
    }
    if (!applied.has(7)) {
      await client.query(comfySchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (7)");
    }
    if (!applied.has(8)) {
      await client.query(sitePagesSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (8)");
    }
    if (!applied.has(9)) {
      await client.query(connectorsSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (9)");
    }
    if (!applied.has(10)) {
      await client.query(promoReferralSchema);
      await client.query("INSERT INTO social_promote_migrations (version) VALUES (10)");
    }
  }, "READ COMMITTED").catch((error) => {
    bootstraps.delete(pool);
    throw error;
  });
  bootstraps.set(pool, bootstrap);
  return bootstrap;
}
