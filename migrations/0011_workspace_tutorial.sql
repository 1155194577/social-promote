ALTER TABLE users ADD COLUMN tutorial_seen INTEGER NOT NULL DEFAULT 0 CHECK (tutorial_seen IN (0, 1));
UPDATE users SET tutorial_seen = 1;
