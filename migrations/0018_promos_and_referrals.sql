INSERT OR IGNORE INTO settings (key, value) VALUES ('referral_credits', 10);

ALTER TABLE users ADD COLUMN referral_code TEXT;
CREATE UNIQUE INDEX users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL;

CREATE TABLE promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redemptions_count INTEGER NOT NULL DEFAULT 0 CHECK (redemptions_count >= 0),
  expires_at INTEGER CHECK (expires_at IS NULL OR expires_at > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (max_redemptions IS NULL OR redemptions_count <= max_redemptions)
);
CREATE INDEX promo_codes_active ON promo_codes(active, created_at);

CREATE TABLE promo_redemptions (
  id TEXT PRIMARY KEY,
  promo_id TEXT NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (promo_id, user_id)
);
CREATE INDEX promo_redemptions_user ON promo_redemptions(user_id, created_at);

CREATE TRIGGER apply_promo_redemption BEFORE INSERT ON promo_redemptions BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM promo_codes
    WHERE id = NEW.promo_id AND active = 1
      AND (max_redemptions IS NULL OR redemptions_count < max_redemptions)
      AND (expires_at IS NULL OR expires_at > unixepoch())
  ) THEN RAISE(ABORT, 'promo_unavailable') END;
  UPDATE promo_codes SET redemptions_count = redemptions_count + 1 WHERE id = NEW.promo_id;
END;

CREATE TABLE referrals (
  id TEXT PRIMARY KEY,
  referrer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  referrer_credits INTEGER NOT NULL CHECK (referrer_credits >= 0),
  referred_credits INTEGER NOT NULL CHECK (referred_credits >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (referrer_user_id <> referred_user_id)
);
CREATE INDEX referrals_referrer ON referrals(referrer_user_id, created_at);
