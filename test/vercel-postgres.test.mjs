import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import handler, { createRateLimiter, createVercelEnv, handleVercelRequest } from "../api/index.ts";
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
    ["datetime('now', '-30 days')", "to_char((NOW() AT TIME ZONE 'UTC') - INTERVAL '30 days', 'YYYY-MM-DD HH24:MI:SS')"],
    ["strftime('%H', a.created_at)", "to_char(CAST(a.created_at AS TIMESTAMP), 'HH24')"],
    ["MAX(unixepoch(), next_check)", "GREATEST(floor(extract(epoch FROM NOW()))::BIGINT, next_check)"],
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
  assert.deepEqual(calls.splice(0), ["BEGIN ISOLATION LEVEL SERIALIZABLE", "INSERT INTO things VALUES ($1)", "COMMIT", "release"]);
  await assert.rejects(db.batch([db.prepare("INSERT INTO things VALUES (?)").bind(1), db.prepare("ERROR")]), /query failed/);
  assert.deepEqual(calls, ["BEGIN ISOLATION LEVEL SERIALIZABLE", "INSERT INTO things VALUES ($1)", "ERROR", "ROLLBACK", "release"]);
});

test("D1 retries the whole serializable batch on commit conflicts up to three times", async () => {
  let attempts = 0;
  let rollbacks = 0;
  let alwaysFails = false;
  const db = createPostgresD1FromPool({ connect: async () => ({
    async query(query) {
      if (query === "ROLLBACK") rollbacks++;
      if (query === "COMMIT" && (alwaysFails || attempts < 2)) throw Object.assign(new Error("serialization failure"), { code: "40001" });
      if (query.text) attempts++;
      return { command: "SELECT", rows: [{ attempt: attempts }], rowCount: 1, fields: [{ name: "attempt" }] };
    },
    release() {},
  }) });
  const statements = [db.prepare("SELECT attempt")];
  assert.deepEqual((await db.batch(statements))[0].results, [{ attempt: 2 }]);
  assert.equal(rollbacks, 1);
  alwaysFails = true;
  await assert.rejects(db.batch(statements), { code: "40001" });
  assert.equal(attempts, 6);
  assert.equal(rollbacks, 5);
});

test("Vercel rate limiter allows 12 requests per key per minute and expires windows", async () => {
  let now = 0;
  const limiter = createRateLimiter(() => now);
  for (let i = 0; i < 12; i++) assert.deepEqual(await limiter.limit({ key: "client" }), { success: true });
  now = 59_999;
  assert.deepEqual(await limiter.limit({ key: "client" }), { success: false });
  assert.deepEqual(await limiter.limit({ key: "other" }), { success: true });
  now = 60_000;
  assert.deepEqual(await limiter.limit({ key: "client" }), { success: true });
});

test("lead limiter at capacity preserves active lead and sign-in limits", async () => {
  let now = 0;
  const limiter = createRateLimiter(() => now);
  const first = { key: "203.0.113.1" };
  const oldestLead = { key: "lead:oldest:203.0.113.2" };
  for (let i = 0; i < 12; i++) {
    assert.equal((await limiter.limit(first)).success, true);
    assert.equal((await limiter.limit(oldestLead)).success, true);
  }
  for (let i = 0; i < 9_999; i++) {
    assert.equal((await limiter.limit({ key: `lead:campaign-${i}:203.0.113.2` })).success, true);
  }
  const newLead = { key: "lead:new:203.0.113.2" };
  assert.equal((await limiter.limit(newLead)).success, false);
  assert.equal((await limiter.limit({ key: "lead:campaign-9998:203.0.113.2" })).success, true);
  assert.equal((await limiter.limit({ key: "203.0.113.3" })).success, true);
  assert.equal((await limiter.limit(first)).success, false);
  assert.equal((await limiter.limit(oldestLead)).success, false);
  now = 60_000;
  assert.equal((await limiter.limit(newLead)).success, true);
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
  const env = { DATABASE_URL: connectionString, SITE_URL: origin, CRON_SECRET: "test-cron-secret", ADMIN_EMAILS: "pg-admin@example.com",
    SOCIAL_TOKEN_KEY: "fixture", X_CLIENT_ID: "fixture", X_CLIENT_SECRET: "fixture" };
  let cookie;
  const call = async (path, status, { data, form, method = data === undefined && !form ? "GET" : "POST", authorization, headers } = {}) => {
    const response = await handleVercelRequest(new Request(origin + path, {
      method, headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(authorization ? { Authorization: authorization } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      ...(form ? { body: form } : data === undefined ? {} : { body: JSON.stringify(data) }),
    }), env);
    assert.equal(response.status, status, path + (response.status === status ? "" : ": " + await response.clone().text()));
    return response;
  };
  const waitForBlocked = async (pid) => {
    for (let i = 0; i < 100; i++) {
      const { rows: [blocked] } = await pool.query(
        "SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid]);
      if (blocked) return blocked.pid;
      await delay(20);
    }
    assert.fail("Expected a blocked Postgres transaction");
  };
  assert.deepEqual(await (await call("/api/beta", 200)).json(), { betaCredits: 50 });
  const signup = await call("/api/auth/signup", 201, { data: { email: "pg@example.com", password: "test-password-strong" } });
  cookie = signup.headers.get("set-cookie").split(";", 1)[0];
  assert.equal((await (await call("/api/auth/me", 200)).json()).user.tutorialSeen, false);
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
    title: "C# Toolkit", url: "https://product.example/demo", description: "A sample campaign.",
  } })).json();
  const post = campaign.posts.find(({ platform }) => platform === "x");
  assert.ok(post);
  const assetBytes = Uint8Array.of(0, 255, 17, 128);
  const form = new FormData();
  form.set("file", new File([assetBytes], "clip.webm", { type: "video/webm" }));
  form.set("campaignId", campaign.id);
  const { asset } = await (await call("/api/assets", 201, { form })).json();
  await call(`/api/campaigns/posts/${post.id}/asset`, 200, { method: "PATCH", data: { assetId: asset.id } });
  const { campaigns } = await (await call("/api/campaigns", 200)).json();
  assert.deepEqual(campaigns[0].posts.find(({ id }) => id === post.id).asset, asset);
  const assetPath = new URL(asset.url).pathname;
  assert.deepEqual(new Uint8Array(await (await call(assetPath, 200)).arrayBuffer()), assetBytes);
  assert.deepEqual(new Uint8Array(await (await call(assetPath, 206, { headers: { Range: "bytes=1-2" } })).arrayBuffer()), Uint8Array.of(255, 17));
  const tracked = await call(new URL(post.trackedUrl).pathname, 302, { headers: {
    "x-vercel-ip-country": "BR", "x-vercel-ip-country-region": "SP", "x-vercel-ip-city": "S%C3%A3o%20Paulo",
  } });
  const clickToken = new URL(tracked.headers.get("location")).searchParams.get("sp_click");
  assert.ok(clickToken);
  const traction = await (await call("/api/traction", 200)).json();
  assert.equal(traction.clicks, 1);
  assert.equal(traction.hourly[0].clicks, 1);
  assert.deepEqual(await db.prepare("SELECT country, region, city FROM clicks").first(), { country: "BR", region: "SP", city: "São Paulo" });
  const leadData = { campaignId: campaign.id, name: "Lead", email: "lead@example.com", targetCountry: "BR", valueCents: 12345, clickToken };
  await db.prepare("UPDATE clicks SET device = 'Bot' WHERE event_token = ?").bind(clickToken).run();
  await call("/api/crm/leads", 400, { data: leadData });
  await db.prepare("UPDATE clicks SET device = NULL WHERE event_token = ?").bind(clickToken).run();
  const { lead, deal } = await (await call("/api/crm/leads", 201, { data: leadData })).json();
  assert.equal(lead.post_id, post.id);
  assert.equal(lead.country, "BR");
  const { leads } = await (await call("/api/decisions/lead-scores", 200)).json();
  assert.equal(leads[0].signals.targetCountry, "BR");
  assert.equal(leads[0].signals.dealValue, 123.45);
  const amount = 4_000_000_000;
  const patched = await (await call(`/api/crm/deals/${deal.id}`, 200, { method: "PATCH", data: { stage: "won", valueCents: amount } })).json();
  assert.match(patched.deal.closed_at, /\.\d{3}$/);
  assert.equal(patched.deal.value_cents, amount);
  const uid = await db.prepare("SELECT id FROM users WHERE email = ?").bind("pg@example.com").first("id");
  await db.batch([
    db.prepare(`INSERT INTO publications (id, post_id, variant, likes, comments, shares, views, published_at)
      VALUES ('review-publication', ?, 'A', ?, ?, ?, ?, 21600)`)
      .bind(post.id, amount, amount, amount, amount),
    db.prepare(`INSERT INTO engagement_comments (publication_id, id, author, body, source)
      VALUES ('review-publication', 'review-comment', 'Reader', 'Hello!', 'manual')`),
    db.prepare(`INSERT INTO studio_assets (id, user_id, title, asset_kind, aspect_ratio, lighting_preset, mime_type, share_code)
      VALUES ('review-asset', ?, 'Review video', 'sample', '16:9', 'studio', 'video/webm', 'review-share')`).bind(uid),
    db.prepare("INSERT INTO studio_video_parts (asset_id, part, bytes) VALUES ('review-asset', 0, ?)").bind(Uint8Array.of(0, 255, 17, 128)),
  ]);
  const { totals } = await (await call("/api/engagement", 200)).json();
  assert.deepEqual(totals, { likes: amount, comments: amount, shares: amount, views: amount });
  const bandits = await (await call(`/api/decisions/bandits?campaignId=${campaign.id}`, 200)).json();
  assert.equal(bandits.windows.arms.find(({ id }) => id === "1").clicks, 1);
  const support = `/api/support/${campaign.id}`;
  const inbox = async () => (await (await call(support, 200)).json()).tickets;
  assert.ok((await inbox()).some(({ source, message }) => source === "comment" && message === "Hello!"));
  const providerComment = db.prepare(`INSERT OR REPLACE INTO engagement_comments (publication_id, id, author, author_id, body, source)
    VALUES ('review-publication', ?, 'Reader', ?, ?, 'api')`);
  await db.prepare("INSERT INTO connections VALUES (?, 'x', 'fixture-account', 'fixture-token', unixepoch() + 86400 * 4)").bind(uid).run();
  await providerComment.bind("self", "fixture-account", "Our own X reply").run();
  await providerComment.bind("customer", "customer-account", "Can I get an invoice?").run();
  const customer = (await inbox()).find(({ message }) => message === "Can I get an invoice?");
  assert.ok(customer);
  assert.ok(!(await inbox()).some(({ message }) => message === "Our own X reply"));
  const answer = "Invoices are available under Billing.";
  await call(`${support}/faq`, 201, { data: { question: customer.message, answer } });
  assert.equal((await (await call(`${support}/tickets/${customer.id}/draft`, 200, { method: "POST" })).json()).draft, answer);
  await providerComment.bind("customer", "customer-account", "Where is my invoice?").run();
  const edited = (await inbox()).find(({ id }) => id === customer.id);
  assert.deepEqual([edited.message, edited.draft], ["Where is my invoice?", null]);
  const publicForm = `/api/public/support/${campaign.id}`;
  await call(publicForm, 200);
  const { id: unrelatedTicket } = await (await call(publicForm, 201, {
    data: { name: "Reader", email: "reader@example.com", message: "Public ticket" },
  })).json();
  const unrelatedDraft = await call(`${support}/tickets/${unrelatedTicket}/draft`, 200, { method: "POST" });
  assert.equal((await unrelatedDraft.json()).draft, "Thanks for reaching out. A team member can look into this for you.");
  const shortAnswer = "Yes, it supports 4K.";
  const cSharpAnswer = "Yes, it supports C#.";
  await call(`${support}/faq`, 201, { data: { question: "Is it 4K?", answer: shortAnswer } });
  await call(`${support}/faq`, 201, { data: { question: "Is it HD?", answer: "Yes, it supports HD." } });
  await call(`${support}/faq`, 201, { data: { question: "C#?", answer: cSharpAnswer } });
  for (const [message, expected] of [
    ["Is it 4K?", shortAnswer], ["can it do 4k?", shortAnswer], ["Is it HD?", "Yes, it supports HD."],
    ["C#", cSharpAnswer], ["C++?", "Thanks for reaching out. A team member can look into this for you."],
  ]) {
    const { id } = await (await call(publicForm, 201, { data: { name: "Reader", email: "reader@example.com", message } })).json();
    const result = await (await call(`${support}/tickets/${id}/draft`, 200, { method: "POST" })).json();
    assert.equal(result.draft, expected, message);
  }

  const evergreen = `/api/evergreen/${campaign.id}`;
  const ruleData = { metric: "engagement", minimum: 1, intervalDays: 7, enabled: true };
  const { rule } = await (await call(`${evergreen}/x`, 200, { method: "PUT", data: ruleData })).json();
  const { windows } = await (await call(evergreen, 200)).json();
  assert.equal(windows.x[0].basis, "history");
  const creditsBeforeRepost = (await (await call("/api/auth/me", 200)).json()).user.credits;
  await call("/api/cron", 200, { authorization: "Bearer test-cron-secret" });
  assert.deepEqual((await (await call("/api/social/queue", 200)).json()).queue, []);
  assert.equal((await (await call("/api/auth/me", 200)).json()).user.credits, creditsBeforeRepost);
  assert.match((await (await call(evergreen, 200)).json()).rules[0].reason, /video\/webm.*X/);
  await call(`/api/campaigns/posts/${post.id}/asset`, 200, { method: "PATCH", data: { assetId: null } });
  await call(`${evergreen}/x`, 200, { method: "PUT", data: ruleData });
  await call("/api/cron", 200, { authorization: "Bearer test-cron-secret" });
  const queued = (await (await call("/api/social/queue", 200)).json()).queue.find(({ hook }) => hook === "Another way to try C# Toolkit");
  assert.equal(queued.status, "queued");
  await call(`${evergreen}/x`, 200, { method: "PUT", data: { ...ruleData, enabled: false } });
  await assert.rejects(db.prepare(`INSERT INTO queue (id, user_id, post_id, account_id, scheduled_at, status, evergreen_rule_id)
    VALUES ('inactive-repost', ?, ?, 'fixture-account', unixepoch(), 'failed', ?)`).bind(uid, post.id, rule.id).run(), /evergreen_inactive/);
  const { ticket } = await (await call("/api/decisions/triage", 201, {
    data: { subject: "Beta plan", message: "Do you have a free beta plan?", dealValue: 45 },
  })).json();
  const { tickets } = await (await call("/api/decisions/triage", 200)).json();
  assert.deepEqual(tickets, [ticket]);
  const draft = { publicationId: "review-publication", commentId: "review-comment", source: "manual" };
  const reply = await (await call("/api/engagement/reply-draft", 200, { data: draft })).json();
  assert.match(reply.reply, /Thanks for reaching out/);
  await call("/api/engagement/reply-draft", 404, { data: { ...draft, commentId: "missing" } });
  const video = "/api/studio/shared/review-share/video";
  assert.deepEqual(new Uint8Array(await (await call(video, 200)).arrayBuffer()), Uint8Array.of(0, 255, 17, 128));
  assert.deepEqual(new Uint8Array(await (await call(video, 206, { headers: { Range: "bytes=1-2" } })).arrayBuffer()), Uint8Array.of(255, 17));
  const authOptions = { data: {}, headers: { "x-vercel-forwarded-for": "203.0.113.10" } };
  const leadOptions = { data: {}, headers: { "x-vercel-forwarded-for": "203.0.113.10" } };
  for (let i = 0; i < 12; i++) {
    await call("/api/auth/login", 400, authOptions);
    await call(`/api/public/leads/${campaign.id}`, 400, leadOptions);
  }
  await call("/api/auth/login", 429, authOptions);
  await call(`/api/public/leads/${campaign.id}`, 429, leadOptions);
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

  const locker = await second.connect();
  try {
    await locker.query("BEGIN");
    await locker.query("UPDATE users SET plan = 'pro', stripe_customer = 'review-stripe' WHERE id = $1", [uid]);
    await locker.query("INSERT INTO stripe_events (id, created, customer_id) VALUES ('newer', 200, 'review-stripe')");
    const older = db.batch([
      db.prepare(`UPDATE users SET plan = 'starter' WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM stripe_events WHERE customer_id = 'review-stripe' AND created > 100)`).bind(uid),
      db.prepare("INSERT OR IGNORE INTO stripe_events (id, created, customer_id) VALUES ('older', 100, 'review-stripe')"),
    ]);
    await waitForBlocked(locker.processID);
    await locker.query("COMMIT");
    assert.equal((await older)[0].meta.changes, 0);
    assert.equal(await db.prepare("SELECT plan FROM users WHERE id = ?").bind(uid).first("plan"), "pro");
  } finally {
    await locker.query("ROLLBACK");
    locker.release();
  }

  const sessionWriter = await second.connect();
  const newPassword = "rotated-admin-password";
  try {
    await sessionWriter.query("BEGIN");
    await sessionWriter.query("LOCK TABLE sessions IN ROW EXCLUSIVE MODE");
    const reset = spawn(process.execPath, ["scripts/provision-admin.mjs", "--postgres"], {
      env: { ...process.env, POSTGRES_URL: connectionString, ADMIN_EMAIL: env.ADMIN_EMAILS, ADMIN_PASSWORD: newPassword },
      stdio: "ignore",
    });
    const exited = once(reset, "exit");
    const adminPid = await waitForBlocked(sessionWriter.processID);
    const racingLogin = handleVercelRequest(new Request(origin + "/api/auth/login", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: env.ADMIN_EMAILS, password: adminPassword }),
    }), env);
    await waitForBlocked(adminPid);
    await sessionWriter.query("COMMIT");
    assert.deepEqual(await exited, [0, null]);
    assert.equal((await racingLogin).status, 401);
    await call("/api/auth/me", 401);
    await call("/api/auth/login", 200, { data: { email: env.ADMIN_EMAILS, password: newPassword } });
  } finally {
    await sessionWriter.query("ROLLBACK");
    sessionWriter.release();
  }
});
