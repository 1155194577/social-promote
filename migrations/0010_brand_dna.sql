CREATE TABLE brand_dna (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  consent_at INTEGER NOT NULL,
  website TEXT NOT NULL,
  socials TEXT NOT NULL,
  profile TEXT NOT NULL,
  unavailable TEXT NOT NULL,
  synthesis TEXT NOT NULL CHECK (synthesis IN ('ai', 'fallback', 'edited'))
);
