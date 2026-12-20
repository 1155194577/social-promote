ALTER TABLE users ADD COLUMN admin_provisioned INTEGER NOT NULL DEFAULT 0 CHECK (admin_provisioned IN (0, 1));
