import { spawnSync } from "node:child_process";
import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12 || password.length > 128) {
  console.error("Set ADMIN_EMAIL and an ADMIN_PASSWORD with 12–128 characters.");
  process.exit(1);
}
const salt = randomBytes(16);
const encoded = salt.toString("base64url") + "." + pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("base64url");
const q = (value) => "'" + value.replaceAll("'", "''") + "'";
const id = randomUUID();
const rotate = process.argv.includes("--rotate");
const sql = rotate
  ? `UPDATE users SET password = ${q(encoded)} WHERE email = ${q(email)};
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ${q(email)});`
  : `INSERT OR IGNORE INTO users (id, email, password, credits) VALUES (${q(id)}, ${q(email)}, ${q(encoded)}, 0);
INSERT INTO usage (id, user_id, kind, month, credit_delta)
SELECT ${q(randomUUID())}, u.id, 'grant', strftime('%Y-%m','now'), s.value FROM users u CROSS JOIN settings s WHERE u.id = ${q(id)} AND s.key = 'beta_credits';`;
const target = process.argv.includes("--remote") ? "--remote" : "--local";
const env = { ...process.env };
delete env.ADMIN_PASSWORD;
const result = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", target, "--json", "--command", sql], { env, encoding: "utf8" });
try {
  const [insert] = JSON.parse(result.stdout);
  if (result.status !== 0 || !insert.success) throw new Error();
  if (!insert.meta.changes) {
    console.error(rotate ? "Admin account does not exist." : "Admin account already exists; no password was changed.");
    process.exitCode = 1;
  } else console.log(rotate ? "Admin password rotated." : "Admin account provisioned.");
} catch {
  console.error("Admin provisioning failed. Check D1 access and apply migrations first.");
  process.exitCode = 1;
}
