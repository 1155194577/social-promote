import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import handler, { createVercelEnv, handleVercelRequest } from "../api/index.ts";
import { createPostgresD1FromPool, createPostgresPool, translateSql } from "../vercel/postgres-d1.ts";
import { ensurePostgresSchema } from "../vercel/schema.ts";

test("translate SQLite parameters, conflict clauses and date formats", () => {
  assert.equal(translateSql(`SELECT '?', 'it''s ?', ?, ?2, ?1, ?, "?", 1 -- ?`), `SELECT '?', 'it''s ?', $1, $2, $1, $3, "?", 1 -- ?`);
  assert.equal(translateSql("INSERT OR IGNORE INTO conversions (click_id, source) SELECT id, 'pixel' FROM clicks WHERE event_token = ?;"),
    "INSERT INTO conversions (click_id, source) SELECT id, 'pixel' FROM clicks WHERE event_token = $1 ON CONFLICT DO NOTHING;");
  assert.equal(translateSql("INSERT OR REPLACE INTO engagement_comments (publication_id, source, id, body) VALUES (?, ?, ?, ?)"),
    "INSERT INTO engagement_comments (publication_id, source, id, body) VALUES ($1, $2, $3, $4) ON CONFLICT (publication_id, source, id) DO UPDATE SET body = EXCLUDED.body");
  assert.throws(() => translateSql("INSERT OR REPLACE INTO unknown (id) VALUES (?)"), /Unsupported/);
  for (const [input, expected] of [
    ["datetime('now')", "to_char((NOW() AT TIME ZONE 'UTC'), 'YYYY-MM-DD HH24:MI:SS')"],
    ["strftime('%Y-%m-%d %H:%M:%f', 'now')", "to_char((NOW() AT TIME ZONE 'UTC'), 'YYYY-MM-DD HH24:MI:SS.MS')"],
    ["strftime('%Y-%m-%d %H:00:00','now', '-23 hours')", "to_char((NOW() AT TIME ZONE 'UTC') - INTERVAL '23 hours', 'YYYY-MM-DD HH24:00:00')"],
    ["strftime('%Y-%m-%dT%H:00:00Z', a.created_at)", `to_char(CAST(a.created_at AS TIMESTAMP), 'YYYY-MM-DD"T"HH24:00:00"Z"')`],
  ]) assert.equal(translateSql(input), expected);
});

test("D1 statements bind immutably, return rows and changes, and expose raw results", async () => {
  const query = async ({ text, values, rowMode }) => {
    const rows = values.length ? [rowMode === "array" ? values : { name: values[0] }] : [];
    return { command: text.startsWith("SELECT") ? "SELECT" : "UPDATE", rowCount: rows.length, rows, fields: [{ name: "name" }] };
  };
  const db = createPostgresD1FromPool({ query });
  const statement = db.prepare("SELECT ? AS name");
  assert.equal(await statement.first(), null);
  assert.deepEqual(await statement.bind("A").first(), { name: "A" });
  assert.equal(await statement.bind("B").first("name"), "B");
  assert.equal(await statement.bind(null).first("name"), null);
  await assert.rejects(statement.bind("A").first("missing"), /column not found/);
  assert.deepEqual((await statement.bind("A").all()).results, [{ name: "A" }]);
  assert.deepEqual(await statement.bind("A").raw({ columnNames: true }), [["name"], ["A"]]);
  assert.deepEqual(await statement.raw(), []);
  assert.equal((await db.prepare("UPDATE things SET name = ?").bind("A").run()).meta.changes, 1);
});

test("D1 batches commit on success and roll back before releasing on failure", async () => {
  const calls = [];
  const db = createPostgresD1FromPool({ connect: async () => ({
    async query(query) {
      calls.push(query.text ?? query);
      if (query.text === "ERROR") throw new Error("query failed");
      return { command: "INSERT", rows: [], rowCount: 1, fields: [] };
    },
    release: () => calls.push("release"),
  }) });
  assert.deepEqual(await db.batch([]), []);
  assert.equal((await db.batch([db.prepare("INSERT INTO things VALUES (?)").bind(1)]))[0].meta.changes, 1);
  assert.deepEqual(calls.splice(0), ["BEGIN", "INSERT INTO things VALUES ($1)", "COMMIT", "release"]);
  await assert.rejects(db.batch([db.prepare("INSERT INTO things VALUES (?)").bind(1), db.prepare("ERROR")]), /query failed/);
  assert.deepEqual(calls, ["BEGIN", "INSERT INTO things VALUES ($1)", "ERROR", "ROLLBACK", "release"]);
});

test("Postgres bootstrap covers the D1 tables, indexes and triggers", async () => {
  const dir = new URL("../migrations/", import.meta.url);
  const migrations = (await Promise.all((await readdir(dir)).map((name) => readFile(new URL(name, dir), "utf8")))).join("\n");
  const schema = await readFile(new URL("../vercel/schema.ts", import.meta.url), "utf8");
  for (const [, kind, name] of migrations.matchAll(/^CREATE (TABLE|(?:UNIQUE )?INDEX|TRIGGER) (\w+)/gm)) {
    if (!name.endsWith("_next")) assert.ok(schema.includes(`CREATE ${kind} ${name} `) || schema.includes(`CREATE ${kind} ${name}(`), name);
  }
});

test("Vercel serves health and OpenAPI without a database, and resolves the site URL", async () => {
  assert.equal(createVercelEnv({}).SITE_URL, "http://localhost:3000");
  assert.equal(createVercelEnv({ VERCEL_URL: "preview.vercel.app" }).SITE_URL, "https://preview.vercel.app");
  const env = { VERCEL_URL: "preview.vercel.app", VERCEL_PROJECT_PRODUCTION_URL: "example.vercel.app" };
  assert.equal(createVercelEnv(env).SITE_URL, "https://example.vercel.app");
  assert.equal(createVercelEnv({ ...env, SITE_URL: "https://social.example" }).SITE_URL, "https://social.example");
  assert.equal(createVercelEnv({}).LOCAL_FIXTURES, "true");
  assert.equal(createVercelEnv({ LOCAL_FIXTURES: "false" }).LOCAL_FIXTURES, "false");
  const dispatch = (path) => handleVercelRequest(new Request("https://preview.vercel.app" + path), env);
  assert.deepEqual(await (await dispatch("/api/health")).json(), { ok: true });
  assert.deepEqual((await (await dispatch("/openapi.json")).json()).servers, [{ url: "https://example.vercel.app" }]);
  assert.equal((await dispatch("/api/beta")).status, 503);
  assert.equal((await dispatch("/api/cron")).status, 401);
});

test("the Node function handles a rewritten request and writes the response to HTTP", async (t) => {
  const server = createServer(handler).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/index?__sp_route=%2Fapi%2Fhealth`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: true });
});

test("Vercel endpoints with Postgres, including schema bootstrap, ledger, and CRM", {
  skip: !process.env.SOCIAL_PROMOTE_TEST_POSTGRES_URL && "Set SOCIAL_PROMOTE_TEST_POSTGRES_URL to an empty disposable Postgres database",
}, async (t) => {
  const connectionString = process.env.SOCIAL_PROMOTE_TEST_POSTGRES_URL;
  const pool = createPostgresPool(connectionString);
  const second = createPostgresPool(connectionString);
  t.after(() => Promise.all([pool.end(), second.end()]));
  const bootstrap = ensurePostgresSchema(pool);
  assert.equal(bootstrap, ensurePostgresSchema(pool));
  await Promise.all([bootstrap, ensurePostgresSchema(second)]);
  const db = createPostgresD1FromPool(pool);
  const origin = "https://social.example";
  const env = { DATABASE_URL: connectionString, SITE_URL: origin, CRON_SECRET: "test-cron-secret", ADMIN_EMAILS: "pg-admin@example.com" };
  let cookie;
  const call = async (path, status, { data, method = data === undefined ? "GET" : "POST", authorization } = {}) => {
    const response = await handleVercelRequest(new Request(origin + path, {
      method, headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(authorization ? { Authorization: authorization } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    }), env);
    assert.equal(response.status, status, path + (response.status === status ? "" : ": " + await response.clone().text()));
    return response;
  };
  assert.deepEqual(await (await call("/api/beta", 200)).json(), { betaCredits: 50 });
  const signup = await call("/api/auth/signup", 201, { data: { email: "pg@example.com", password: "test-password-strong" } });
  cookie = signup.headers.get("set-cookie").split(";", 1)[0];
  await call("/api/auth/signup", 409, { data: { email: "pg@example.com", password: "test-password-strong" } });
  const brandInput = { consent: true, website: "https://product.demo" };
  await call("/api/brand-dna/scan", 400, { data: brandInput });
  const { brand } = await (await call("/api/brand-dna/scan", 200, {
    data: { ...brandInput, samples: "We make analytics simple for small teams." },
  })).json();
  assert.equal(brand.synthesis, "fallback");
  assert.deepEqual(brand.unavailable, ["website"]);
  assert.deepEqual((await (await call("/api/crm/pipeline", 200)).json()).items, []);
  const { campaign } = await (await call("/api/campaigns", 201, { data: {
    title: "Postgres campaign", url: "https://product.example/demo", description: "A sample campaign.",
  } })).json();
  const post = campaign.posts.find(({ platform }) => platform === "x");
  assert.ok(post);
  const tracked = await call(new URL(post.trackedUrl).pathname, 302);
  assert.ok(new URL(tracked.headers.get("location")).searchParams.get("sp_click"));
  const traction = await (await call("/api/traction", 200)).json();
  assert.equal(traction.clicks, 1);
  assert.equal(traction.hourly[0].clicks, 1);
  const { deal } = await (await call("/api/crm/leads", 201, { data: {
    campaignId: campaign.id, name: "Lead", email: "lead@example.com",
  } })).json();
  const patched = await (await call(`/api/crm/deals/${deal.id}`, 200, { method: "PATCH", data: { stage: "won" } })).json();
  assert.match(patched.deal.closed_at, /\.\d{3}$/);
  const uid = await db.prepare("SELECT id FROM users WHERE email = ?").bind("pg@example.com").first("id");
  const charge = db.prepare("INSERT INTO usage (id, user_id, kind, month, quota, credit_delta) VALUES (?, ?, 'publishing', '2099-01', ?, ?)");
  await charge.bind("charge", uid, 1, -1).run();
  await assert.rejects(charge.bind("over-quota", uid, 1, -1).run(), /quota_exhausted/);
  await assert.rejects(charge.bind("over-balance", uid, 2, -100).run(), /credits_exhausted/);
  const balance = () => db.prepare("SELECT credits FROM users WHERE id = ?").bind(uid).first("credits");
  const debited = await balance();
  await db.prepare("DELETE FROM usage WHERE id = ?").bind("charge").run();
  assert.equal(await balance(), debited + 1);
  const originalCode = await db.prepare("SELECT code FROM posts WHERE id = ?").bind(post.id).first("code");
  await assert.rejects(db.prepare("INSERT INTO experiments (post_id, code, hook, body) VALUES (?, ?, 'Hook', 'Body')")
    .bind(post.id, originalCode).run(), /Tracked link already exists/);
  await call("/api/cron", 200, { authorization: "Bearer test-cron-secret" });
  await call("/api/admin/stats", 403);
  const adminPassword = "test-admin-password";
  const provision = spawnSync(process.execPath, ["scripts/provision-admin.mjs", "--postgres"], {
    env: { ...process.env, POSTGRES_URL: connectionString, ADMIN_EMAIL: env.ADMIN_EMAILS, ADMIN_PASSWORD: adminPassword },
    encoding: "utf8",
  });
  assert.equal(provision.status, 0, provision.stderr);
  const login = await call("/api/auth/login", 200, { data: { email: env.ADMIN_EMAILS, password: adminPassword } });
  cookie = login.headers.get("set-cookie").split(";", 1)[0];
  const { users } = await (await call("/api/admin/users", 200)).json();
  assert.deepEqual(users.map(({ email }) => email), [env.ADMIN_EMAILS, "pg@example.com"]);
  await call("/api/admin/stats", 200);
});
