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
const id = randomUUID();
if (process.argv.includes("--postgres")) await provisionPostgres();
else provisionD1();

async function provisionPostgres() {
  const { createPostgresPool, inTransaction, postgresConnectionString } = await import("../vercel/postgres-d1.ts");
  const { ensurePostgresSchema } = await import("../vercel/schema.ts");
  const connectionString = postgresConnectionString(process.env);
  if (!connectionString) {
    console.error("Set a Postgres connection URI before using --postgres.");
    process.exitCode = 1;
    return;
  }
  let pool;
  try {
    pool = createPostgresPool(connectionString);
    await ensurePostgresSchema(pool);
    await inTransaction(pool, async (client) => {
      await client.query("LOCK TABLE sessions IN SHARE ROW EXCLUSIVE MODE");
      const { rows: [user] } = await client.query(`INSERT INTO users (id, email, password, credits, admin_provisioned) VALUES ($1, $2, $3, 0, 1)
        ON CONFLICT(email) DO UPDATE SET password = excluded.password, admin_provisioned = 1 RETURNING id`, [id, email, encoded]);
      if (user.id === id) {
        await client.query(`INSERT INTO usage (id, user_id, kind, month, credit_delta)
          SELECT $1, $2, 'grant', $3, value FROM settings WHERE key = 'beta_credits'`,
        [randomUUID(), id, new Date().toISOString().slice(0, 7)]);
      }
      await client.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    }, "READ COMMITTED");
    console.log("Admin account provisioned with a new password; previous sessions revoked.");
  } catch {
    console.error("Admin provisioning failed. Check Postgres access and schema ownership.");
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

function provisionD1() {
  const q = (value) => "'" + value.replaceAll("'", "''") + "'";
  const sql = `INSERT INTO users (id, email, password, credits) VALUES (${q(id)}, ${q(email)}, ${q(encoded)}, 0)
ON CONFLICT(email) DO UPDATE SET password = excluded.password;
INSERT INTO usage (id, user_id, kind, month, credit_delta)
SELECT ${q(randomUUID())}, u.id, 'grant', strftime('%Y-%m','now'), s.value FROM users u CROSS JOIN settings s WHERE u.id = ${q(id)} AND s.key = 'beta_credits';
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ${q(email)});
UPDATE users SET admin_provisioned = 1 WHERE email = ${q(email)};`;
  const target = process.argv.includes("--remote") ? "--remote" : "--local";
  const config = process.env.WRANGLER_CONFIG ? ["--config", process.env.WRANGLER_CONFIG] : [];
  const env = { ...process.env };
  delete env.ADMIN_PASSWORD;
  const result = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", target, ...config, "--json", "--command", sql], { env, encoding: "utf8" });
  try {
    const [insert] = JSON.parse(result.stdout);
    if (result.status !== 0 || !insert.success) throw new Error();
    console.log("Admin account provisioned with a new password; previous sessions revoked.");
  } catch {
    console.error("Admin provisioning failed. Check D1 access and apply migrations first.");
    process.exitCode = 1;
  }
}
