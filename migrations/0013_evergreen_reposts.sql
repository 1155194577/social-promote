CREATE TABLE evergreen_rules (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  metric TEXT NOT NULL CHECK (metric IN ('clicks', 'engagement', 'conversions')),
  minimum INTEGER NOT NULL CHECK (minimum >= 1),
  interval_days INTEGER NOT NULL CHECK (interval_days BETWEEN 1 AND 90),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_check INTEGER NOT NULL DEFAULT (unixepoch()),
  last_scheduled_at INTEGER,
  reason TEXT,
  UNIQUE (campaign_id, platform)
);
CREATE INDEX evergreen_ready ON evergreen_rules(next_check, id) WHERE enabled = 1;

ALTER TABLE queue ADD COLUMN repost_hook TEXT;
ALTER TABLE queue ADD COLUMN evergreen_rule_id TEXT REFERENCES evergreen_rules(id) ON DELETE SET NULL;
CREATE INDEX queue_evergreen_history ON queue(evergreen_rule_id, scheduled_at DESC) WHERE evergreen_rule_id IS NOT NULL;
ALTER TABLE clicks ADD COLUMN repost_job_id TEXT REFERENCES queue(id);

CREATE TRIGGER evergreen_active BEFORE INSERT ON queue WHEN NEW.evergreen_rule_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM evergreen_rules WHERE id = NEW.evergreen_rule_id AND enabled = 1)
  THEN RAISE(ABORT, 'evergreen_inactive') END;
END;
