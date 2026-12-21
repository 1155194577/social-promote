import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { promisify } from "node:util";
import { unstable_splitSqlQuery } from "wrangler";
import { defaultPlatformIds, platformIds, platforms } from "../shared/catalog.ts";

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler"));
const { build } = wranglerRequire("esbuild");
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const exec = promisify(execFile);
const liveState = process.env.DESK_E2E_LOCAL_STATE;
const base = liveState ? new URL(process.env.BASE_URL || "http://localhost:8787").origin : "http://localhost:8787";
const scheduledPath = liveState ? "/cdn-cgi/handler/scheduled" : "/__scheduled";
if (liveState && new URL(base).hostname !== "localhost") throw new Error("Use an isolated localhost Worker for this test.");

test("Worker E2E: public tickets, social inbox, metered FAQ replies and evergreen cron", { timeout: 45000 }, async (t) => {
  const { request, seed, publishFixture, seedCampaigns } = liveState ? {
    request: fetch,
    async seed(user, post) {
      assert.match(user, /^[a-f0-9-]{36}$/);
      assert.match(post, /^[a-f0-9-]{36}$/);
      await exec(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--persist-to", liveState, "--command",
        `INSERT INTO connections VALUES ('${user}', 'x', 'fixture-account', 'fixture-token', unixepoch() + 86400 * 4);
         INSERT INTO clicks (post_id, referrer, created_at) VALUES ('${post}', '', date('now', '-1 day') || ' 03:10:00');`]);
    },
    async publishFixture(job, status) {
      assert.match(job, /^[a-f0-9-]{36}$/);
      assert.ok(["published", "failed"].includes(status));
      await exec(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--persist-to", liveState, "--command",
        `UPDATE queue SET status = '${status}' WHERE id = '${job}';
          INSERT INTO publications (id, post_id, variant, likes) SELECT id, post_id, variant, 8 FROM queue WHERE id = '${job}' AND status = 'published';`]);
    },
  } : await localWorker(t);
  const call = async (path, { method = "GET", data, form, cookie, origin = base, status = 200 } = {}) => {
    const multipart = form && new Request(base, { method, body: form });
    const response = await request(base + path, {
      method, redirect: "manual", headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}),
        ...(multipart ? { "Content-Type": multipart.headers.get("Content-Type") } : data ? { "Content-Type": "application/json" } : {}) },
      body: multipart ? await multipart.arrayBuffer() : data && JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${path}: ${response.status === status ? "" : await response.clone().text()}`);
    return response;
  };
  const nonce = crypto.randomUUID();
  const signup = async (name) => {
    const res = await call("/api/auth/signup", { method: "POST", data: { email: `${name}-${nonce}@example.com`, password: crypto.randomUUID() }, status: 201 });
    return { cookie: res.headers.get("Set-Cookie").split(";", 1)[0], user: (await res.json()).user };
  };
  const { cookie, user } = await signup("owner");
  const other = (await signup("other")).cookie;
  const campaign = (await (await call("/api/campaigns", {
    cookie, method: "POST", data: { title: "Atlas", url: "https://example.com/atlas", description: "A project planning tool." }, status: 201,
  })).json()).campaign;
  await verifyDesk(call, campaign, cookie, other);
  await verifyRepost(call, seed, publishFixture, campaign, user, cookie, other);
  if (seedCampaigns) {
    await seedCampaigns(user.id);
    const first = (await (await call("/api/campaigns/options", { cookie })).json());
    assert.equal(first.campaigns.length, 40);
    assert.ok(!first.campaigns.some((item) => item.id === campaign.id));
    const second = (await (await call(`/api/campaigns/options?after=${first.next}`, { cookie })).json());
    assert.deepEqual(second.campaigns, [{ id: campaign.id, title: campaign.title }]);
    assert.equal(second.next, null);
    assert.deepEqual((await (await call(`/api/campaigns/options?after=${first.next}`, { cookie: other })).json()).campaigns, []);
  }
});

async function localWorker(t) {
  const bundle = await build({
    stdin: { contents: `import worker from "./worker/index.ts";
      export default { async fetch(req, env, ctx) {
        if (new URL(req.url).pathname !== "/__scheduled") return worker.fetch(req, env, ctx);
        const pending = [];
        worker.scheduled(null, env, { waitUntil: (task) => pending.push(task) });
        await Promise.all(pending);
        return new Response("done");
      } };`, resolveDir: process.cwd() },
    bundle: true, platform: "browser", format: "esm", write: false,
  });
  const mf = new Miniflare(convertV4MiniflareOptions({
    script: bundle.outputFiles[0].text, modules: true, compatibilityDate: "2025-12-01", cf: false,
    d1Databases: { DB: "desk-e2e" },
    bindings: { SITE_URL: base, LOCAL_FIXTURES: "true", SOCIAL_TOKEN_KEY: "fixture", X_CLIENT_ID: "fixture", X_CLIENT_SECRET: "fixture" },
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(dir)).sort()) {
    const sql = await readFile(new URL(name, dir), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }
  return {
    request: mf.dispatchFetch.bind(mf),
    async seedCampaigns(user) {
      await db.batch(Array.from({ length: 40 }, (_, i) => db.prepare(`INSERT INTO campaigns (id, user_id, title, url, description, created_at)
        VALUES (?, ?, ?, 'https://example.com', '', datetime('now', '+1 day'))`).bind(crypto.randomUUID(), user, `New product ${i}`)));
    },
    async seed(user, post) {
      await db.prepare("INSERT INTO connections VALUES (?, 'x', 'fixture-account', 'fixture-token', unixepoch() + 86400 * 4)").bind(user).run();
      await db.prepare("INSERT INTO clicks (post_id, referrer, created_at) VALUES (?, '', date('now', '-1 day') || ' 03:10:00')").bind(post).run();
    },
    async publishFixture(job, status) {
      await db.batch([
        db.prepare("UPDATE queue SET status = ? WHERE id = ?").bind(status, job),
        db.prepare("INSERT INTO publications (id, post_id, variant, likes) SELECT id, post_id, variant, 8 FROM queue WHERE id = ? AND status = 'published'").bind(job),
      ]);
    },
  };
}

const credits = async (call, cookie) => (await (await call("/api/auth/me", { cookie })).json()).user.credits;

async function verifyDesk(call, campaign, cookie, other) {
  const support = `/api/support/${campaign.id}`;
  const publicUrl = `/api/public/support/${campaign.id}`;
  const external = "https://product.example.com";
  await call(publicUrl, { method: "OPTIONS", origin: external, status: 204 });
  assert.deepEqual(await (await call(publicUrl, { origin: external })).json(), { title: "Atlas" });
  await call(publicUrl, { method: "POST", origin: external, data: { name: "Pat", email: "bad", message: "Question" }, status: 400 });
  const question = "Can I get an invoice?";
  const message = question + "票".repeat(3000 - question.length);
  await call(publicUrl, { method: "POST", origin: external, data: { name: "Pat", email: "pat@example.com", message: message + "票" }, status: 400 });
  const submission = await call(publicUrl, {
    method: "POST", origin: external, data: { name: "Pat", email: "pat@example.com", category: "billing", message }, status: 201,
  });
  assert.equal(submission.headers.get("Access-Control-Allow-Origin"), "*");
  const { id } = await submission.json();
  await call(support, { status: 401 });
  await call(support, { cookie: other, status: 404 });
  await call(`${support}/faq`, { cookie, method: "POST", origin: external, data: { question: "Q", answer: "A" }, status: 403 });
  await call(`${support}/faq`, { cookie, method: "POST", data: { question: "Does Atlas have an API?", answer: "Yes, on Pro." }, status: 201 });
  const answer = "Invoices are available under Workspace → Billing history.";
  await call(`${support}/faq`, { cookie, method: "POST", data: { question: "Where can I get an invoice?", answer }, status: 201 });
  const beforeDraft = await credits(call, cookie);
  assert.equal((await (await call(`${support}/tickets/${id}/draft`, { cookie, method: "POST" })).json()).draft, answer);
  assert.equal(await credits(call, cookie), beforeDraft - 1);
  await call(`${support}/tickets/${id}`, { cookie, method: "PATCH", data: { urgency: "urgent", status: "escalated", handoff: "Ask billing." } });
  await call(`${support}/dm`, { cookie, method: "POST", data: { platform: "whatsapp", author: "Ari", message: "Hello!" }, status: 201 });
  const x = campaign.posts.find((post) => post.platform === "x");
  await call("/api/engagement", { cookie, method: "POST", data: { postId: x.id, likes: 5, comment: "Can I share this?", author: "Jo" }, status: 201 });
  const inbox = (await (await call(support, { cookie })).json()).tickets;
  assert.deepEqual(inbox.map((ticket) => ticket.source).sort(), ["comment", "dm", "form"]);
  const ticket = inbox.find((ticket) => ticket.id === id);
  assert.equal(ticket.message, message);
  assert.equal(ticket.draft, answer);
  assert.equal(ticket.status, "escalated");
  assert.equal(ticket.category, "billing");
  assert.equal(ticket.handoff, "Ask billing.");
  assert.equal(ticket.due_at - ticket.created_at, 2 * 3600);
  await call(`${support}/tickets/${id}/send`, { cookie, method: "POST", data: { text: answer }, status: 409 });
  await call(`${support}/tickets/${id}`, { cookie, method: "PATCH", data: { status: "resolved" } });
  const resolved = (await (await call(`${support}?status=resolved`, { cookie })).json()).tickets;
  assert.deepEqual(resolved.map((ticket) => ticket.id), [id]);
  assert.ok(resolved[0].resolved_at);
}

async function verifyRepost(call, seed, publishFixture, campaign, user, cookie, other) {
  const repost = `/api/evergreen/${campaign.id}`;
  const post = campaign.posts.find((item) => item.platform === "x");
  await seed(user.id, post.id);
  await call(`/api/campaigns/${post.id}/experiment`, { cookie, method: "POST", data: { hook: "A different hook", body: "A different body" }, status: 201 });
  const rule = { metric: "engagement", minimum: 5, intervalDays: 7, enabled: true };
  await call(`${repost}/x`, { cookie: other, method: "PUT", data: rule, status: 404 });
  await call(`${repost}/x`, { cookie, method: "PUT", data: rule });
  const windows = (await (await call(repost, { cookie })).json()).windows;
  assert.deepEqual(Object.keys(windows).sort(), [...platformIds].sort());
  assert.deepEqual(windows.x[0], { hour: 3, basis: "history" });
  const beforeRepost = await credits(call, cookie);
  const attachment = new FormData();
  attachment.append("file", new File(["fixture"], "clip.webm", { type: "video/webm" }));
  const { asset } = await (await call("/api/assets", { cookie, method: "POST", form: attachment, status: 201 })).json();
  const setAsset = (assetId) => call(`/api/campaigns/posts/${post.id}/asset`, { cookie, method: "PATCH", data: { assetId } });
  await setAsset(asset.id);
  await call(scheduledPath);
  assert.deepEqual((await (await call("/api/social/queue", { cookie })).json()).queue, []);
  assert.equal(await credits(call, cookie), beforeRepost);
  assert.match((await (await call(repost, { cookie })).json()).rules[0].reason, /video\/webm.*X/);
  await setAsset(null);
  await call(`${repost}/x`, { cookie, method: "PUT", data: rule });
  await Promise.all([call(scheduledPath), call(scheduledPath)]);
  const queue = (await (await call("/api/social/queue", { cookie })).json()).queue;
  assert.equal(queue.length, 1, JSON.stringify(await (await call(repost, { cookie })).json()));
  assert.equal(queue[0].status, "queued");
  assert.equal(queue[0].hook, "Another way to try Atlas");
  assert.equal(new Date(queue[0].scheduled_at * 1000).getUTCHours(), 3);
  assert.equal(await credits(call, cookie), beforeRepost - 1);
  const { rules } = await (await call(repost, { cookie })).json();
  assert.equal(rules[0].next_check - queue[0].scheduled_at, 7 * 86400);
  const experimentPath = `/api/experiments/${post.id}`;
  const original = (await (await call(experimentPath, { cookie })).json()).a;
  const experimentArms = async () => (await (await call(`/api/decisions/bandits?campaignId=${campaign.id}`, { cookie })).json())
    .experiments.find((experiment) => experiment.postId === post.id).bandit.arms;
  const originalArms = await experimentArms();
  const repostLink = `/r/evergreen/${queue[0].id}`;
  await call(repostLink, { status: 404 });
  await publishFixture(queue[0].id, "failed");
  const link = await call(repostLink, { status: 302 });
  const target = new URL(link.headers.get("Location"));
  assert.equal(target.searchParams.get("utm_content"), queue[0].id);
  const data = { name: "Repost lead", email: "repost-lead@example.com", utm_content: target.searchParams.get("utm_content") };
  const captureLead = async (id) => (await (await call(`/api/public/leads/${id}`, {
    method: "POST", origin: "https://example.com", data, status: 201,
  })).json()).lead;
  const lead = await captureLead(campaign.id);
  assert.equal(lead.click_id, null);
  assert.equal(lead.post_id, post.id);
  assert.equal(lead.variant, queue[0].variant);
  assert.equal(lead.utm_content, queue[0].id);
  const otherCampaign = (await (await call("/api/campaigns", {
    cookie: other, method: "POST", data: { title: "Other", url: "https://example.com/other", description: "Another product." }, status: 201,
  })).json()).campaign;
  assert.equal((await captureLead(otherCampaign.id)).post_id, null);
  await call(`/r/conversion.gif?click=${target.searchParams.get("sp_click")}`);
  await publishFixture(queue[0].id, "published");
  assert.deepEqual((await (await call(experimentPath, { cookie })).json()).a, original);
  assert.deepEqual(await experimentArms(), originalArms);
  const traction = await (await call("/api/traction", { cookie })).json();
  assert.equal(traction.conversions, 1);
}

test("Browser E2E: landing showcase and all standard brand icons", { skip: !liveState, timeout: 25000 }, async () => {
  const { stdout } = await exec(process.env.CHROME_BIN || "google-chrome", [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--dump-dom", "--virtual-time-budget=8000", base,
  ], { maxBuffer: 4 * 1024 * 1024, timeout: 20000 });
  for (const title of ["HyperFrames promo videos", "External AI agent MCP", "Country &amp; platform analytics", "Built-in Leads / CRM",
    "Unified AI comment &amp; customer service desk", "Smart best-time auto-reposting", "Decision Engine"]) {
    assert.ok(stdout.includes(title), `Missing landing feature: ${title}`);
  }
  const channels = stdout.match(/<ul class="hero-channels"[^>]*>(.*?)<\/ul>/s)?.[1] ?? "";
  assert.equal([...channels.matchAll(/<svg\b/g)].length, defaultPlatformIds.length);
  for (const platform of defaultPlatformIds.map((id) => platforms[id].name)) {
    assert.ok(channels.includes(`aria-label="${platform}"`), `Missing brand: ${platform}`);
  }
  assert.match(stdout, /published engagement and comments, and compare two drafts with A\/B testing/);
  assert.match(stdout, /through a revenue pipeline/);
});
