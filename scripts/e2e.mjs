import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { defaultPlatformIds as expectedPlatforms } from "../shared/catalog.ts";
import { isQualityChineseDraft } from "../worker/chinese-drafts.ts";

const base = new URL(process.env.BASE_URL || "https://promote.johnny-co.tech").origin;
const title = "Northstar Notes";
const url = "https://example.com/northstar?existing=keep";
const description = "A shared notes app for small creative teams. Capture meeting decisions, assign owners to next steps, and keep the whole team aligned. Currently inviting users to a free beta.";
const token = () => randomBytes(18).toString("hex");

class Client {
  cookie = "";
  async request(path, { method = "GET", data, status = 200, headers } = {}) {
    const response = await fetch(base + path, {
      method, redirect: "manual",
      headers: { Origin: base, ...(this.cookie ? { Cookie: this.cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}), ...headers },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(120000),
    });
    const content = response.headers.get("Content-Type") ?? "";
    const body = content.startsWith("application/json") ? await response.json() : await response.text();
    const details = typeof body === "object" ? JSON.stringify(body).replace(/sp_live_[\w-]{43}/g, "[redacted API key]") : "";
    assert.equal(response.status, status, `${method} ${path}: HTTP ${response.status} ${details}`);
    const set = response.headers.get("Set-Cookie");
    if (set) this.cookie = set.split(";", 1)[0];
    return { body, headers: response.headers };
  }
  async get(path) { return (await this.request(path)).body; }
  async write(path, data, status = 200, method = "POST") { return (await this.request(path, { method, data, status })).body; }
}

async function verifyAgentAccess(member, other, admin, product) {
  const visitor = new Client();
  const spec = await visitor.get("/openapi.json");
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.components.securitySchemes.personalApiKey.scheme, "bearer");
  assert.equal(spec.paths["/api/v1/posts/generate"].post.operationId, "generate_posts");

  await visitor.request("/api/api-keys", { status: 401 });
  await member.request("/api/api-keys", { method: "POST", data: { name: "Wrong origin" }, headers: { Origin: "https://example.com" }, status: 403 });
  const { key, value } = await member.write("/api/api-keys", { name: "E2E agent" }, 201);
  const { key: otherKey, value: otherValue } = await other.write("/api/api-keys", { name: "Other agent" }, 201);
  assert.ok(/^sp_live_[\w-]{43}$/.test(value), "Key uses the sp_live_ format");
  assert.equal(key.masked, `sp_live_••••${value.slice(-4)}`);
  const list = await member.get("/api/api-keys");
  assert.ok(!JSON.stringify(list).includes(value));
  assert.deepEqual(list.keys, [key]);
  const otherList = await other.get("/api/api-keys");
  assert.ok(!JSON.stringify(otherList).includes(otherValue));
  assert.deepEqual(otherList.keys, [otherKey]);
  await other.request(`/api/api-keys/${key.id}`, { method: "DELETE", status: 404 });

  const headers = { Authorization: `Bearer ${value}`, Accept: "application/json, text/event-stream" };
  let id = 0;
  const rpc = (method, params, request = {}) => visitor.request("/mcp", {
    method: "POST", data: { jsonrpc: "2.0", id: ++id, method, params }, ...request,
    headers: { ...headers, ...request.headers },
  });
  const call = async (name, args, resultStatus = 200, opts = {}) => {
    const { body } = await rpc("tools/call", { name, arguments: args }, opts);
    assert.equal(body.jsonrpc, "2.0");
    assert.equal(body.id, id);
    assert.equal(body.error, undefined);
    assert.equal(!!body.result.isError, resultStatus !== 200);
    if (resultStatus !== 200) assert.equal(body.result.structuredContent.status, resultStatus);
    return body.result.structuredContent;
  };
  await rpc("initialize", { protocolVersion: "2025-11-25" }, { status: 401, headers: { Authorization: "" } });
  await rpc("initialize", { protocolVersion: "2025-11-25" }, { status: 403, headers: { Origin: "https://example.com" } });
  const initialized = (await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "local-e2e", version: "1" } })).body;
  assert.equal(initialized.result.protocolVersion, "2025-11-25");
  assert.ok(initialized.result.capabilities.tools);
  headers["MCP-Protocol-Version"] = initialized.result.protocolVersion;
  await visitor.request("/mcp", { method: "POST", headers, data: { jsonrpc: "2.0", method: "notifications/initialized" }, status: 202 });
  await visitor.request("/mcp", { headers, status: 405 });
  const { tools } = (await rpc("tools/list")).body.result;
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    "create_campaign", "generate_hyperframe_video", "generate_posts", "get_quota_status", "get_traction_metrics", "list_campaigns", "schedule_post",
  ]);
  const legacy = { ...headers, "MCP-Protocol-Version": "2025-03-26" };
  const notification = { jsonrpc: "2.0", method: "notifications/initialized" };
  const ping = { jsonrpc: "2.0", id: "batch-ping", method: "ping" };
  const discovery = { jsonrpc: "2.0", id: "batch-list", method: "tools/list" };
  const batch = [ping, notification, null, discovery];
  const { body: batchResult } = await visitor.request("/mcp", { method: "POST", headers: legacy, data: batch });
  assert.deepEqual(batchResult, [
    { jsonrpc: "2.0", id: ping.id, result: {} },
    { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC message." } },
    { jsonrpc: "2.0", id: discovery.id, result: { tools } },
  ]);
  const noReplies = await visitor.request("/mcp", { method: "POST", headers: legacy, data: [notification, notification], status: 202 });
  assert.equal(noReplies.body, "");
  for (const [batchHeaders, data] of [[headers, [ping]], [legacy, []]]) {
    const rejected = await visitor.request("/mcp", { method: "POST", headers: batchHeaders, data, status: 400 });
    assert.equal(rejected.body.error.code, -32600);
  }
  console.log("✓ MCP 2025-03-26 batch replies omit notifications; notification-only batches return 202");
  const baseline = await call("get_quota_status");
  const { campaign } = await call("create_campaign", product);
  assert.deepEqual(campaign.posts, []);
  assert.equal((await call("get_quota_status")).credits, baseline.credits);
  const { campaign: generated } = await call("generate_posts", { campaignId: campaign.id });
  assert.equal(generated.id, campaign.id);
  const manual = generated.posts.find(({ platform }) => platform === "whatsapp");
  assert.ok(manual);
  await call("generate_posts", { campaignId: campaign.id }, 409);
  await call("schedule_post", { postId: manual.id }, 409);
  await call("generate_posts", { campaignId: campaign.id }, 404, { headers: { Authorization: `Bearer ${otherValue}` } });
  await call("schedule_post", { postId: manual.id }, 404, { headers: { Authorization: `Bearer ${otherValue}` } });
  const video = await call("generate_hyperframe_video", { campaignId: campaign.id });
  assert.equal(video.status, "draft");
  assert.equal(video.durationSeconds, video.scenes.at(-1).endSeconds);
  assert.equal((await call("get_traction_metrics")).clicks, (await member.get("/api/traction")).clicks);
  assert.ok((await call("list_campaigns")).campaigns.some(({ id }) => id === campaign.id));
  const after = (await visitor.request("/api/v1/quota", { headers })).body;
  assert.equal(after.credits, baseline.credits - 2);
  assert.equal(after.usage.generation.used, baseline.usage.generation.used + 2);
  assert.equal(after.usage.publishing.used, baseline.usage.publishing.used);
  assert.equal(after.credits, (await member.get("/api/auth/me")).user.credits);
  await member.request("/api/v1/quota", { status: 401 });
  const rest = await visitor.request("/api/v1/campaigns", { method: "POST", headers: { ...headers, Origin: "https://example.com" }, data: product, status: 201 });
  assert.deepEqual(rest.body.campaign.posts, []);
  assert.equal((await visitor.request("/api/v1/posts/generate", { method: "POST", headers, data: { campaignId: campaign.id }, status: 409 })).body.error, "This campaign already has posts.");
  const adjust = (change) => admin.write(`/api/admin/users/${after.id}`, change, 200, "PATCH");
  try {
    await adjust({ generation_limit: after.usage.generation.used });
    await call("generate_posts", { campaignId: rest.body.campaign.id }, 429);
    await adjust({ generation_limit: null, creditDelta: -after.credits });
    await call("generate_posts", { campaignId: rest.body.campaign.id }, 402);
  } finally {
    const current = (await member.get("/api/auth/me")).user;
    await adjust({ generation_limit: null, creditDelta: after.credits - current.credits });
  }

  await member.request(`/api/api-keys/${key.id}`, { method: "DELETE" });
  assert.deepEqual((await member.get("/api/api-keys")).keys, []);
  await rpc("tools/list", undefined, { status: 401 });
  await visitor.request("/api/v1/quota", { headers, status: 401 });
  await other.request(`/api/api-keys/${otherKey.id}`, { method: "DELETE" });
  console.log("✓ Personal keys shown once and account-scoped; MCP discovery and campaign/video tools, REST, metering, tenant isolation and revocation");
}

export async function run({ afterChecks } = {}) {
  assert.ok(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD, "Set ADMIN_EMAIL and ADMIN_PASSWORD");
  const initialCredits = Number(process.env.EXPECTED_BETA_CREDITS || 50);
  const admin = new Client();
  const member = new Client();
  const visitor = new Client();
  const another = new Client();
  const email = `e2e-${token().slice(0, 8)}@example.com`;
  const account = { email, password: token() };
  const product = { title, url, description };

  assert.equal((await visitor.get("/api/health")).ok, true);
  assert.match(await visitor.get("/"), /<title>Social Promote<\/title>/);
  await visitor.request("/api/admin/users", { status: 401 });
  assert.equal((await visitor.get("/api/beta")).betaCredits, initialCredits);
  const signup = await member.request("/api/auth/signup", { method: "POST", data: account, status: 201 });
  assert.match(signup.headers.get("Set-Cookie"), /HttpOnly/i);
  assert.equal(signup.body.user.credits, initialCredits);
  assert.equal(signup.body.user.plan, "beta");
  const id = signup.body.user.id;
  await member.request("/api/admin/users", { status: 403 });
  await member.request("/api/campaigns", { method: "POST", data: product, status: 403, headers: { Origin: "https://example.com" } });
  await member.write("/api/auth/logout");
  await member.request("/api/auth/me", { status: 401 });
  assert.equal((await member.write("/api/auth/login", account)).user.email, email);
  console.log("✓ Public landing served; beta signup grants credits; cookie, logout, login, access controls and origin enforcement");

  const preferences = {
    name: title, url, category: description, goal: "signups", platforms: ["linkedin", "xiaohongshu", "wechat"],
    audience: "small creative teams", regions: "worldwide", tone: "conversational", frequency: "weekly",
  };
  assert.equal((await member.get("/api/onboarding")).status, "pending");
  assert.equal((await member.write("/api/onboarding/skip")).status, "skipped");
  await member.write("/api/onboarding", { ...preferences, platforms: ["unknown"] }, 400, "PUT");
  assert.equal((await member.write("/api/onboarding", preferences, 200, "PUT")).status, "completed");
  await member.write("/api/onboarding", { ...preferences, frequency: "several" }, 200, "PUT");
  assert.equal((await member.get("/api/onboarding")).preferences.frequency, "several");
  assert.equal((await member.write("/api/onboarding/skip")).status, "completed");
  console.log("✓ Onboarding can be skipped, completed and edited; saved preferences survive reload");

  const initial = await member.get("/api/traction");
  const { campaign } = await member.write("/api/campaigns", {}, 201);
  assert.equal(campaign.title, title);
  assert.equal(campaign.url, url);
  assert.deepEqual(campaign.posts.map(({ platform }) => platform), expectedPlatforms);
  for (const post of campaign.posts) {
    assert.ok(post.hook && post.body && post.copy.includes(post.trackedUrl), post.platform);
    assert.ok(post.hashtags.length > 0, post.platform + " hashtags");
    assert.equal(new URL(post.trackedUrl).origin, base);
  }
  assert.equal(new Set(campaign.posts.map((item) => item.trackedUrl)).size, expectedPlatforms.length);
  assert.equal((await member.get("/api/auth/me")).user.credits, initialCredits - 1);
  assert.ok((await member.get("/api/campaigns")).campaigns.some(({ id }) => id === campaign.id));
  console.log(`✓ Workers AI returned persisted native drafts, hashtags and unique links for all ${expectedPlatforms.length} standard channels; one credit used`);

  const sample = campaign.posts[0];
  const linkPath = new URL(sample.trackedUrl).pathname;
  const referrer = "community.example.org";
  await visitor.request(linkPath, { method: "HEAD", status: 302 });
  for (const [platform, referer, count] of [["x", `https://${referrer}/launch?private=not-stored`, 5], ["linkedin", "https://www.linkedin.com/feed/", 3], ["threads", "", 2]]) {
    const track = campaign.posts.find((post) => post.platform === platform);
    for (let i = 0; i < count; i++) {
      const click = await visitor.request(new URL(track.trackedUrl).pathname, { status: 302, headers: referer ? { Referer: referer } : {} });
      const destination = new URL(click.headers.get("Location"));
      for (const [key, value] of [["existing", "keep"], ["utm_source", platform], ["utm_medium", "social"], ["utm_campaign", "northstar-notes"], ["utm_content", new URL(track.trackedUrl).pathname.split("/").at(-1)]]) assert.equal(destination.searchParams.get(key), value);
    }
  }
  const traction = await member.get("/api/traction");
  assert.equal(traction.clicks, initial.clicks + 10);
  assert.equal(traction.platforms.find(({ platform }) => platform === "x").clicks, 5);
  assert.equal(traction.referrers.find((item) => item.referrer === referrer).clicks, 5);
  assert.equal(traction.posts.find(({ id }) => id === sample.id).clicks, 5);
  await visitor.request("/r/nonexistent1", { status: 404 });
  console.log("✓ Ten short-link redirects preserved query parameters and added UTMs; Traction shows clicks, referrers, channels and top posts");

  const social = await member.get("/api/social");
  assert.equal(social.platforms.length, expectedPlatforms.length);
  const manual = campaign.posts.find((post) => post.platform === "whatsapp");
  assert.equal(social.platforms.find(({ platform }) => platform === manual.platform).supported, false);
  assert.equal(social.platforms.find(({ platform }) => platform === "substack").supported, false);
  await member.write("/api/social/queue", { postId: manual.id }, 409);
  assert.deepEqual((await member.get("/api/social/queue")).queue, []);
  const checkout = await member.write("/api/billing/checkout", { plan: "starter" });
  const billing = await member.get("/api/billing");
  assert.equal(checkout.mode, "demo");
  assert.match(checkout.message, /No payment/);
  assert.equal(billing.mode, "demo");
  assert.equal((await member.write("/api/billing/portal")).mode, "demo");
  await visitor.request("/api/webhooks/stripe", { method: "POST", data: {}, status: 503 });
  console.log("✓ Copy-only publishing is rejected; Stripe demo checkout/portal never charge and unconfigured webhook fails closed");

  const auth = await admin.write("/api/auth/login", { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  assert.equal(auth.user.admin, true);
  assert.ok((await admin.get(`/api/admin/users?q=${encodeURIComponent(email)}`)).users.some((row) => row.id === id && row.onboarding_status === "completed"));
  const adjust = (data) => admin.write(`/api/admin/users/${id}`, data, 200, "PATCH");
  await adjust({ creditDelta: 2, generation_limit: 1, publishing_limit: 0, planOverride: "pro" });
  let user = (await member.get("/api/auth/me")).user;
  assert.equal(user.credits, initialCredits + 1);
  assert.equal(user.plan, "pro");
  assert.equal(user.billingPlan, "beta");
  assert.equal(user.usage.publishing.limit, 0);
  await member.write("/api/campaigns", product, 429);
  await adjust({ creditDelta: -user.credits, generation_limit: 5, planOverride: null });
  await member.write("/api/campaigns", product, 402);
  await admin.write("/api/admin/demo-plan", { email, plan: "starter" });
  user = (await member.get("/api/auth/me")).user;
  assert.equal(user.billingPlan, "starter");
  await admin.write("/api/admin/demo-plan", { email, plan: "beta" });
  await adjust({ creditDelta: initialCredits - 1, generation_limit: null, publishing_limit: null });

  const settings = await admin.get("/api/admin/settings");
  try {
    await admin.write("/api/admin/settings", { betaCredits: initialCredits + 7 }, 200, "PATCH");
    assert.equal((await another.write("/api/auth/signup", { email: `e2e-${token().slice(0, 8)}@example.com`, password: token() }, 201)).user.credits, initialCredits + 7);
    assert.equal((await another.get("/api/traction")).clicks, 0);
    assert.deepEqual(await another.get("/api/onboarding"), { status: "pending", preferences: null });
    await another.write("/api/social/queue", { postId: sample.id }, 404);
  } finally {
    await admin.write("/api/admin/settings", settings, 200, "PATCH");
  }
  const totals = await admin.get("/api/admin/stats");
  assert.ok(totals.users >= 3 && totals.clicks >= 10 && totals.usage.some((row) => row.kind === "generation"));
  console.log("✓ Admin user search, credit adjustments, quota/plan overrides, 429 quota, 402 credits, plan simulation, beta grant configuration, tenant isolation and platform-wide stats");

  await verifyAgentAccess(another, member, admin, product);

  if (process.env.VERIFY_CHINESE === "true") {
    const products = [
      { title: "Obsidian", url: "https://obsidian.md", description: "Obsidian stores notes as local Markdown files and lets users make links between their notes.", facts: /Markdown|双向链接|笔记.{0,8}(?:链接|关联)/i },
      { title: "Figma", url: "https://www.figma.com", description: "Figma is a browser-based design tool where teams edit the same design together in real time and leave comments on the canvas.", facts: /实时.{0,10}(?:协作|编辑)|(?:评论|留言)|浏览器/ },
    ];
    for (const { facts, ...product } of products) {
      const { campaign } = await another.write("/api/campaigns", product, 201);
      for (const platform of ["xiaohongshu", "wechat"]) {
        const draft = campaign.posts.find((post) => post.platform === platform);
        assert.ok(isQualityChineseDraft(platform, draft, product.title), `${product.title} ${platform} quality`);
        assert.match(draft.body, facts, `${product.title} ${platform} grounds at least one product feature`);
        console.log(`✓ ${product.title} / ${platform} — ${draft.hook}\n  ${draft.body.replaceAll("\n", " ")}\n  ${draft.hashtags.join(" ")}`);
      }
    }
  }
  console.log(`All live checks passed on ${base}`);
  if (afterChecks) await afterChecks({ base, member, admin });
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) await run();
