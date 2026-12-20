import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { unstable_splitSqlQuery } from "wrangler";

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler"));
const { build } = wranglerRequire("esbuild");
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const base = "http://localhost:8787";
const embedOrigin = "https://landing.example";

test("Worker E2E: public lead capture, CRM stages, tenant isolation, and revenue attribution", { timeout: 45000 }, async (t) => {
  const bundle = await build({ entryPoints: ["worker/index.ts"], bundle: true, platform: "browser", format: "esm", write: false });
  const submissionLimit = 8;
  const mf = new Miniflare(convertV4MiniflareOptions({
    script: bundle.outputFiles[0].text, modules: true, compatibilityDate: "2025-12-01",
    cf: false, d1Databases: { DB: "crm-e2e" }, bindings: { SITE_URL: base, LOCAL_FIXTURES: "true" },
    ratelimits: { AUTH_LIMIT: { namespace_id: "101", simple: { limit: submissionLimit, period: 60 } } },
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(dir)).sort()) {
    const sql = await readFile(new URL(name, dir), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }

  const check = async (path, status, { cookie, data, form, method, cf, origin = base, headers } = {}) => {
    const response = await mf.dispatchFetch(base + path, {
      method: method ?? (data !== undefined || form ? "POST" : "GET"), redirect: "manual", cf,
      headers: {
        ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...headers,
      },
      body: form ? new URLSearchParams(form).toString() : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${path}: ${response.status === status ? "" : await response.clone().text()}`);
    return response;
  };
  const json = async (...args) => (await check(...args)).json();
  const signup = async (email) => (await check("/api/auth/signup", 201, { data: { email, password: "test-password-strong" } }))
    .headers.get("set-cookie").split(";", 1)[0];
  const cookie = await signup("crm-owner@example.com");
  const other = await signup("crm-other@example.com");
  const pipeline = "/api/crm/pipeline";
  await check(pipeline, 401);
  const empty = await json(pipeline, 200, { cookie });
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.campaigns, []);
  assert.deepEqual(empty.summary, {
    totalLeads: 0, totalDeals: 0, winRate: 0, byStage: { new: 0, contacted: 0, qualified: 0, won: 0, lost: 0 },
    openPipelineCents: 0, wonRevenueCents: 0, byCurrency: [], byPlatform: [], byPost: [], byCountry: [],
  });
  const { campaign } = await json("/api/campaigns", 201, {
    cookie, data: { title: "CRM Campaign", url: "https://landing.example/product", description: "A CRM campaign." },
  });
  const { campaign: embedCampaign } = await json("/api/campaigns", 201, {
    cookie, data: { title: "CRM Embed", url: "https://landing.example/product", description: "Shares the same landing page." },
  });
  const { campaign: foreignCampaign } = await json("/api/campaigns", 201, {
    cookie: other, data: { title: "Other Tenant", url: "https://landing.example/product", description: "Another tenant." },
  });
  const post = campaign.posts.find(({ platform }) => platform === "x");
  const { variant } = await json(`/api/campaigns/${post.id}/experiment`, 201, {
    cookie, data: { hook: "Variant B hook", body: "Variant B copy." },
  });
  const aPath = new URL(post.trackedUrl).pathname;
  const aCode = aPath.split("/").at(-1);
  const bCode = new URL(variant.trackedUrl).pathname.split("/").at(-1);
  const publicPath = `/api/public/leads/${campaign.id}`;
  const embedPath = `/api/public/leads/${embedCampaign.id}`;
  const preflight = await check(publicPath, 204, {
    method: "OPTIONS", origin: embedOrigin, headers: { "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "Content-Type" },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  assert.match(preflight.headers.get("access-control-allow-methods"), /\bPOST\b/);
  assert.equal(preflight.headers.get("access-control-allow-headers").toLowerCase(), "content-type");
  const form = await check(`${embedPath}/form`, 200, { origin: embedOrigin });
  assert.match(form.headers.get("content-type"), /^text\/html/);
  assert.equal(form.headers.get("access-control-allow-origin"), "*");
  const html = await form.text();
  assert.match(html, /<form .*method="post"/);
  for (const hint of ["utm_source", "utm_content", "sp_click", "variant"]) assert.ok(html.includes(hint));
  assert.equal(new URL(html.match(/<form action="([^"]+)/)[1], base + embedPath + "/form").pathname, embedPath);
  const invalid = await check(publicPath, 400, { data: { name: "Bad", email: "not-an-email" }, origin: embedOrigin });
  assert.equal(invalid.headers.get("access-control-allow-origin"), "*");
  await check("/api/public/leads/missing/form", 404);
  await check("/api/public/leads/missing", 404, { data: { name: "No campaign", email: "a@example.com" }, origin: null });

  const click = await check(aPath + "?utm_source=reddit", 302, { cf: { country: "JP" } });
  const href = new URL(click.headers.get("location"));
  const clickToken = href.searchParams.get("sp_click");
  assert.ok(clickToken);
  const fromClick = await check(embedPath, 201, {
    origin: embedOrigin, cf: { country: "DE" },
    data: { name: "Clicked Lead", email: "clicked@example.com", sp_click: clickToken, utm_content: bCode, utm_source: "linkedin", value: 100,
      valueCents: 90000, currency: "EUR" },
  });
  assert.equal(fromClick.headers.get("access-control-allow-origin"), "*");
  const { lead: clicked, deal: firstDeal } = await fromClick.json();
  assert.deepEqual([clicked.post_id, clicked.platform, clicked.variant, clicked.utm_content, clicked.country, clicked.source],
    [post.id, "reddit", "A", aCode, "JP", "webhook"]);
  assert.equal(typeof clicked.click_id, "number");
  assert.equal(clicked.campaign_id, campaign.id);
  assert.equal(clicked.user_id, undefined);
  assert.equal(firstDeal.title, "Clicked Lead — CRM Campaign");
  assert.deepEqual([firstDeal.value_cents, firstDeal.currency], [0, "USD"]);
  const foreign = await json(`/api/public/leads/${foreignCampaign.id}`, 201, { data: {
    name: "Cross-tenant fallback", email: "unattributed@example.com", sp_click: clickToken, utm_content: bCode,
  } });
  assert.deepEqual([foreign.lead.campaign_id, foreign.lead.click_id, foreign.lead.post_id], [foreignCampaign.id, null, null]);
  await check(`/api/crm/leads/${foreign.lead.id}`, 200, { cookie: other, method: "DELETE" });
  const clickWithoutGeo = await check(aPath, 302);
  const fallbackToken = new URL(clickWithoutGeo.headers.get("location")).searchParams.get("sp_click");
  await db.prepare("UPDATE clicks SET country = NULL WHERE event_token = ?").bind(fallbackToken).run();
  const fallbackClick = await json(publicPath, 201, { origin: null, cf: { country: "DE" },
    data: { name: "GEO fallback", email: "geo@example.com", clickToken: fallbackToken },
  });
  assert.equal(fallbackClick.lead.country, "DE");
  await check(`/api/crm/leads/${fallbackClick.lead.id}`, 200, { cookie, method: "DELETE" });

  const multilingual = "你好".repeat(1400);
  const { lead: embedded, deal: formDeal } = await json(`${embedPath}?utm_source=x`, 201, {
    cf: { country: "BR" }, origin: embedOrigin,
    form: { name: "Form Lead", email: "form@example.com", utm_content: bCode, variant: "A", value: "40.25", notes: multilingual },
  });
  assert.deepEqual([embedded.click_id, embedded.post_id, embedded.platform, embedded.variant, embedded.utm_content, embedded.country, embedded.source],
    [null, post.id, "x", "B", bCode, "BR", "form"]);
  assert.equal(embedded.campaign_id, campaign.id);
  assert.equal(embedded.notes, multilingual);
  assert.deepEqual([formDeal.value_cents, formDeal.currency], [0, "USD"]);
  await check(embedPath, 400, { form: { name: "Oversize", email: "oversize@example.com", notes: "你".repeat(7500) } });
  const rateProbe = { data: { name: "Invalid", email: "invalid" }, headers: { "CF-Connecting-IP": "192.0.2.9" } };
  for (let i = 0; i < submissionLimit; i++) await check(embedPath, 400, rateProbe);
  const blocked = await check(embedPath, 429, rateProbe);
  assert.match((await blocked.json()).error, /Too many lead submissions/);
  await check(publicPath, 400, rateProbe);
  await check(embedPath, 400, { ...rateProbe, headers: { "CF-Connecting-IP": "192.0.2.10" } });
  const findToken = (token, campaignId = campaign.id) => json("/api/crm/leads", 400, {
    cookie, data: { name: "Token check", email: "token@example.com", campaignId, clickToken: token },
  });
  assert.match((await findToken("bad-token")).error, /Enter a valid tracked click token/);
  assert.match((await findToken("x".repeat(43))).error, /not found for the selected campaign/);
  assert.match((await findToken(clickToken, embedCampaign.id)).error, /not found for the selected campaign/);
  assert.match((await findToken(clickToken, "")).error, /Select the campaign/);
  const { lead: manual, deal: manualDeal } = await json("/api/crm/leads", 201, {
    cookie, data: { name: "Manual Lead", email: "manual@example.com", campaignId: campaign.id, clickToken: "", notes: "Follow up", value: 7, currency: "GBP" },
  });
  assert.equal(manual.source, "manual");
  assert.equal(manual.campaign_id, campaign.id);
  assert.equal(manualDeal.stage, "new");
  assert.deepEqual([manualDeal.value_cents, manualDeal.currency], [700, "GBP"]);
  await check("/api/crm/leads", 404, { cookie: other, data: { name: "Other lead", email: "other@example.com", campaignId: campaign.id } });
  await check("/api/crm/leads", 403, { cookie, origin: embedOrigin, data: { name: "Other origin", email: "a@example.com" } });
  const leadPath = `/api/crm/leads/${manual.id}`;
  const editLead = { method: "PATCH", data: { email: "new@example.com", company: "CRM Co.", notes: "" } };
  await check(leadPath, 404, { ...editLead, cookie: other });
  const { lead: changedLead } = await json(leadPath, 200, { ...editLead, cookie });
  assert.deepEqual([changedLead.email, changedLead.company, changedLead.notes], ["new@example.com", "CRM Co.", ""]);
  await check(leadPath, 404, { cookie: other, method: "DELETE" });

  const dealPath = `/api/crm/deals/${firstDeal.id}`;
  const patch = (data, owner = cookie, status = 200) => json(dealPath, status, { cookie: owner, method: "PATCH", data });
  await patch({ stage: "won" }, other, 404);
  await patch({ stage: "invalid" }, cookie, 400);
  await patch({ value: -1 }, cookie, 400);
  await patch({ currency: "US" }, cookie, 400);
  const qualified = (await patch({ stage: "qualified", value: "180.50" })).deal;
  assert.deepEqual([qualified.stage, qualified.value_cents, qualified.closed_at], ["qualified", 18050, null]);
  const won = (await patch({ stage: "won", valueCents: 20025, notes: "Signed" })).deal;
  assert.ok(won.closed_at);
  assert.equal(won.notes, "Signed");
  assert.equal((await patch({ title: "Signed deal" })).deal.closed_at, won.closed_at);
  assert.equal((await patch({ stage: "contacted" })).deal.closed_at, null);
  await patch({ stage: "won" });
  const manualDealPath = `/api/crm/deals/${manualDeal.id}`;
  await check(manualDealPath, 200, { cookie, method: "PATCH", data: { stage: "lost", valueCents: 700, currency: "USD" } });
  await check(`/api/crm/deals/${formDeal.id}`, 200, { cookie, method: "PATCH", data: { value: "40.25" } });
  const { items, summary, campaigns } = await json(pipeline, 200, { cookie });
  assert.deepEqual(new Set(campaigns.map(({ id }) => id)), new Set([campaign.id, embedCampaign.id]));
  assert.equal(items.find(({ id }) => id === formDeal.id).post_hook, "Variant B hook");
  assert.equal(items.find(({ id }) => id === formDeal.id).post_code, bCode);
  assert.deepEqual([summary.totalLeads, summary.totalDeals, summary.openPipelineCents, summary.wonRevenueCents, summary.winRate], [3, 3, 4025, 20025, 0.5]);
  assert.deepEqual(summary.byStage, { new: 1, contacted: 0, qualified: 0, won: 1, lost: 1 });
  const numbers = ({ leads, openPipelineCents, wonRevenueCents }) => [leads, openPipelineCents, wonRevenueCents];
  assert.deepEqual(numbers(summary.byPlatform.find(({ label }) => label === "reddit")), [1, 0, 20025]);
  assert.deepEqual(numbers(summary.byPost.find(({ key }) => key === `${post.id}:B`)), [1, 4025, 0]);
  assert.deepEqual(numbers(summary.byCountry.find(({ label }) => label === "JP")), [1, 0, 20025]);
  assert.deepEqual((await json(pipeline, 200, { cookie: other })).items, []);
  await check(`/api/crm/deals/${formDeal.id}`, 200, { cookie, method: "PATCH", data: { currency: "EUR" } });
  const mixed = (await json(pipeline, 200, { cookie })).summary;
  assert.equal(mixed.wonRevenueCents, null);
  assert.deepEqual(mixed.byCurrency, [
    { currency: "EUR", openPipelineCents: 4025, wonRevenueCents: 0 },
    { currency: "USD", openPipelineCents: 0, wonRevenueCents: 20025 },
  ]);
  await check(leadPath, 200, { cookie, method: "DELETE" });
  await check(manualDealPath, 404, { cookie, method: "PATCH", data: { stage: "new" } });
  assert.equal((await json(pipeline, 200, { cookie })).summary.totalLeads, 2);
});
