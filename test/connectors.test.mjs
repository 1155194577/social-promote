import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { handleVercelRequest } from "../api/index.ts";
import { defaultPlatformIds, platforms } from "../shared/catalog.ts";
import { connectorIds } from "../shared/connectors.ts";
import { starterContent } from "../shared/site-pages.ts";
import { renderAnalyticsSnippets } from "../worker/connectors.ts";
import { hash } from "../worker/core.ts";
import { app } from "../worker/index.ts";

const origin = "https://promote.example.com";
const root = "/api/connectors";
const migrations = new URL("../migrations/", import.meta.url);
const configs = {
  ga4: { measurementId: "g-test123", apiSecret: "ga-secret" },
  posthog: { apiKey: "phc_12345678" },
  substack: { publicationUrl: "https://newsletter.substack.com/" },
  gsc: { verificationToken: "my-verification_token", siteUrl: "https://my.example.com/p/example" },
  meta_pixel: { pixelId: "1234567890", accessToken: "meta-token" },
  tiktok_pixel: { pixelId: "abcdefgh", accessToken: "tiktok-token" },
  resend: { fromEmail: "leads@example.com", notifyEmail: "owner@example.com", audienceId: "audience-1", apiKey: "re_12345678" },
  webhook: { url: "https://hooks.example.com/my-hook?source=test", signingSecret: "webhook-secret" },
};

async function setup(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of readdirSync(migrations).sort()) sqlite.exec(readFileSync(new URL(name, migrations), "utf8"));
  const tokens = { owner: "a".repeat(43), other: "b".repeat(43) };
  for (const [id, token] of Object.entries(tokens)) {
    sqlite.prepare("INSERT INTO users (id, email, password, credits) VALUES (?, ?, 'hash', 5)").run(id, `${id}@example.com`);
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(await hash(token), id, 2_000_000_000);
  }
  const env = {
    SITE_URL: origin, SOCIAL_TOKEN_KEY: "A".repeat(43),
    DB: {
      prepare(sql) {
        const stmt = sqlite.prepare(sql);
        const bind = (...args) => ({
          first: async (key) => { const row = stmt.get(...args); return (key ? row?.[key] : row) ?? null; },
          all: async () => ({ results: stmt.all(...args) }),
          run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
        });
        return { bind, ...bind() };
      },
      batch: (statements) => Promise.all(statements.map((stmt) => stmt.all())),
    },
  };
  const pending = [];
  const request = (path, method = "GET", data, owner = "owner", headers = {}) => app.fetch(new Request(origin + path, {
    method, headers: { Origin: origin, ...(owner && { Cookie: `__Host-promote=${tokens[owner]}` }),
      ...(data !== undefined && { "Content-Type": "application/json" }), ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), env, { waitUntil(promise) { pending.push(promise); } });
  const save = (id, data = configs[id], owner) => request(`${root}/${id}`, "PUT", data, owner);
  const check = (id) => request(`${root}/${id}/test`, "POST");
  return { env, sqlite, request, save, check, flush: () => Promise.all(pending.splice(0)) };
}

function mockVendors(t) {
  const calls = [];
  let reject = "";
  let feed = "<rss><channel><title><![CDATA[Example Newsletter]]></title><item/><item><title>Issue 2</title></item></channel></rss>";
  t.mock.method(globalThis, "fetch", async (target, options) => {
    const url = new URL(target);
    if (url.host === "cloudflare-dns.com") {
      const answer = url.searchParams.get("name") === "internal.example.com" ? "10.0.0.10" : "93.184.216.34";
      return Response.json({ Status: 0, Answer: url.searchParams.get("type") === "1" ? [{ type: 1, data: answer }] : [] });
    }
    calls.push({ url, options });
    if (reject === url.host) return new Response(null, { status: 503 });
    if (url.hostname === "www.google-analytics.com" && url.pathname.startsWith("/debug")) {
      return Response.json({ validationMessages: url.searchParams.get("api_secret") === "echo-only"
        ? [{ validationCode: "VALUE_INVALID", description: url.searchParams.get("api_secret") }] : [] });
    }
    if (url.hostname.endsWith(".substack.com")) return new Response(feed, { headers: { "Content-Length": Buffer.byteLength(feed) } });
    return new Response(null, { status: 200 });
  });
  return { calls, fail(host) { reject = host; }, setFeed(value) { feed = value; } };
}

test("Substack is a standard copy-pack platform and publication roots and profile URLs are accepted", async (t) => {
  const { env, request } = await setup(t);
  env.BRAND_PAGE_FETCH = false;
  assert.ok(defaultPlatformIds.includes("substack"));
  assert.equal(platforms.substack.max, 2000);
  const social = await (await request("/api/social")).json();
  assert.equal(social.platforms.find(({ platform }) => platform === "substack").supported, false);
  for (const input of ["https://newsletter.substack.com", "https://substack.com/@writer", "@writer"]) {
    const response = await request("/api/brand-dna/scan", "POST", { website: "https://example.com", consent: true, samples: "A newsletter sample.", socials: { substack: input } });
    assert.equal(response.status, 200);
  }
  assert.equal((await request("/api/brand-dna/scan", "POST", { website: "https://example.com", consent: true, socials: { substack: "https://substack.com.unrelated.com/@writer" } })).status, 400);
});

test("connector CRUD validates every provider and seals and redacts private credentials", async (t) => {
  const { env, sqlite, request, save, check } = await setup(t);
  assert.equal((await request(root, "GET", undefined, null)).status, 401);
  assert.equal((await request(`${root}/unknown`, "PUT", {})).status, 404);
  const { connectors: empty } = await (await request(root)).json();
  assert.deepEqual(Object.keys(empty), connectorIds);
  assert.deepEqual(empty.ga4, { connected: false, config: {}, hasSecret: false, updatedAt: null });
  assert.equal((await check("ga4")).status, 404);
  const bad = [
    ["ga4", { measurementId: "bad" }], ["posthog", { apiKey: "bad" }], ["posthog", { host: "https://127.0.0.1", apiKey: "phc_12345678" }],
    ["substack", { publicationUrl: "http://newsletter.substack.com" }], ["gsc", { verificationToken: 'bad"><script>' }],
    ["meta_pixel", { pixelId: "invalid" }], ["tiktok_pixel", { pixelId: "invalid!" }],
    ["resend", { fromEmail: "invalid", apiKey: "re_12345678" }], ["resend", { fromEmail: "owner@example.com" }],
    ["webhook", { url: "https://hooks.example.com", events: ["unknown"] }],
  ];
  for (const [id, data] of bad) assert.equal((await save(id, data)).status, 400, id);
  for (const id of connectorIds) {
    const response = await save(id);
    assert.equal(response.status, 200, id);
    assert.equal((await response.json()).connected, true);
  }
  const keys = ["ga-secret", "phc_12345678", "meta-token", "tiktok-token", "re_12345678", "webhook-secret"];
  const visible = await (await request(root)).text();
  for (const key of keys) assert.ok(!visible.includes(key));
  for (const { secret } of sqlite.prepare("SELECT secret FROM external_connectors WHERE secret IS NOT NULL").all()) {
    assert.match(secret, /^[\w-]+\.[\w-]+$/);
  }
  const updated = await (await save("ga4", { measurementId: "g-new123" })).json();
  assert.deepEqual(updated.config, { measurementId: "G-NEW123" });
  assert.equal(updated.hasSecret, true);
  assert.equal(JSON.parse(visible).connectors.substack.config.publicationUrl, "https://newsletter.substack.com");
  assert.equal((await save("posthog", { host: "https://selfhost.example.com" })).status, 400);
  assert.equal((await (await request(root, "GET", undefined, "other")).json()).connectors.ga4.connected, false);
  await request(`${root}/ga4`, "DELETE", undefined, "other");
  assert.equal((await (await request(root)).json()).connectors.ga4.connected, true);
  assert.equal((await request(`${root}/ga4`, "DELETE")).status, 200);
  assert.deepEqual((await (await request(root)).json()).connectors.ga4, empty.ga4);
  delete env.SOCIAL_TOKEN_KEY;
  assert.equal((await save("ga4")).status, 503);
  assert.equal((await save("ga4", { measurementId: "g-test123" })).status, 200);
});

test("connection tests check configured providers without returning credentials or following redirects", async (t) => {
  const { save, check } = await setup(t);
  const { calls, fail, setFeed } = mockVendors(t);
  for (const id of connectorIds) assert.equal((await save(id)).status, 200, id);
  for (const id of connectorIds) {
    const result = await (await check(id)).json();
    assert.equal(result.ok, true, id);
    if (id === "substack") assert.deepEqual(result, { ok: true, title: "Example Newsletter", itemCount: 2, truncated: false });
    if (id === "tiktok_pixel") assert.equal(result.configurationOnly, true);
  }
  assert.deepEqual(calls.map(({ url }) => [url.host, url.pathname]), [
    ["www.google-analytics.com", "/debug/mp/collect"], ["us.i.posthog.com", "/capture/"], ["newsletter.substack.com", "/feed"],
    ["my.example.com", "/p/example"], ["graph.facebook.com", "/v21.0/1234567890/events"], ["api.resend.com", "/domains"], ["hooks.example.com", "/my-hook"],
  ]);
  assert.ok(calls.every(({ options }) => options.redirect === "manual" && options.signal));
  const last = calls.at(-1).options;
  assert.equal(JSON.parse(last.body).event, "test");
  assert.equal(last.headers["X-SocialPromote-Signature"], "sha256=" + createHmac("sha256", configs.webhook.signingSecret).update(last.body).digest("hex"));
  await save("ga4", { ...configs.ga4, apiSecret: "unverified-secret" });
  assert.deepEqual(await (await check("ga4")).json(), { ok: true, messages: [], payloadOnly: true });
  await save("ga4", { ...configs.ga4, apiSecret: "echo-only" });
  assert.deepEqual(await (await check("ga4")).json(), { ok: false, messages: ["VALUE_INVALID: [redacted]"], payloadOnly: true });
  await save("ga4", { ...configs.ga4, apiSecret: null });
  assert.deepEqual(await (await check("ga4")).json(), { ok: true, configurationOnly: true });
  fail("api.resend.com");
  assert.deepEqual(await (await check("resend")).json(), { ok: false, status: 503 });
  const before = calls.length;
  await save("webhook", { url: "https://internal.example.com" });
  assert.equal((await check("webhook")).status, 502);
  assert.equal(calls.length, before);
  setFeed("<rss><channel><title>Long Newsletter</title><item><description><![CDATA[<item>fake</item>" +
    "x".repeat(600 * 1024) + "]]></description></item><item/></channel></rss>");
  assert.deepEqual(await (await check("substack")).json(), { ok: true, title: "Long Newsletter", itemCount: 1, truncated: true });
  setFeed("<rss><channel><title>Empty Newsletter</title></channel></rss>");
  assert.deepEqual(await (await check("substack")).json(), { ok: true, title: "Empty Newsletter", itemCount: 0, truncated: false });
  setFeed("<rss><channel><title>Malformed RSS</title>");
  assert.equal((await check("substack")).status, 502);
});

test("published pages and blog use only the owner's safe analytics snippets and a matching CSP", async (t) => {
  const { env, sqlite, request, save } = await setup(t);
  assert.equal(await renderAnalyticsSnippets(env, "owner"), "");
  for (const id of connectorIds) assert.equal((await save(id)).status, 200, id);
  for (const [template, slug, owner] of [["launch", "landing", "owner"], ["editorial", "story", "owner"], ["launch", "other", "other"]]) {
    const response = await request("/api/site-pages", "POST", { ...starterContent(template), title: slug, slug, status: "published" }, owner);
    assert.equal(response.status, 201, template);
  }
  for (const path of ["/p/landing", "/blog/story"]) {
    const response = await request(path, "GET", undefined, null);
    const html = await response.text();
    const csp = response.headers.get("content-security-policy");
    for (const mark of ["G-TEST123", "phc_12345678", "my-verification_token", "1234567890", "ABCDEFGH"]) assert.ok(html.includes(mark), mark);
    for (const secret of ["ga-secret", "meta-token", "tiktok-token", "re_12345678", "webhook-secret"]) assert.ok(!html.includes(secret), secret);
    assert.ok(html.match(/<script nonce="([\w-]+)"/)?.[1]);
    assert.ok(csp.includes(`'nonce-${html.match(/<script nonce="([\w-]+)"/)[1]}'`));
    assert.match(csp, /connect-src .*https:\/\/us\.i\.posthog\.com/);
  }
  const other = await request("/p/other", "GET", undefined, null);
  assert.doesNotMatch(await other.text(), /<script|google-site-verification/);
  await save("posthog", { apiKey: "phx_12345678" });
  sqlite.prepare("UPDATE external_connectors SET config_json = ? WHERE provider = 'gsc'").run(JSON.stringify({ verificationToken: 'bad"><script>alert(1)</script>' }));
  const snippets = await renderAnalyticsSnippets(env, "owner");
  assert.doesNotMatch(snippets, /phx_|google-site-verification|alert\(1\)/);
});

test("tracked clicks, deduplicated pixel/webhook conversions and public leads forward after recording", async (t) => {
  const { sqlite, request, save, flush } = await setup(t);
  const { calls, fail } = mockVendors(t);
  sqlite.exec(`INSERT INTO campaigns (id, user_id, title, url, description) VALUES ('campaign', 'owner', 'Launch', 'https://example.com/target?secret=private', '');
    INSERT INTO campaigns (id, user_id, title, url, description) VALUES ('form', 'owner', 'Form', 'https://example.com/form', '');
    INSERT INTO campaigns (id, user_id, title, url, description) VALUES ('other-campaign', 'other', 'Other', 'https://example.com/other', '');
    INSERT INTO posts (id, campaign_id, platform, hook, body, hashtags, code) VALUES
      ('post', 'campaign', 'substack', 'Hook', 'Draft', '[]', 'abcdefghijkl'),
      ('other-post', 'other-campaign', 'substack', 'Hook', 'Draft', '[]', 'mnopqrstuvwx');`);
  for (const id of connectorIds) assert.equal((await save(id)).status, 200, id);
  assert.equal((await save("posthog", { apiKey: "phc_OTHER1234" }, "other")).status, 200);
  fail("www.google-analytics.com");
  const key = (await (await request("/api/traction/conversion-key", "POST", { campaignId: "campaign" })).json()).key;
  const cookie = { Cookie: `sp_visit=${"v".repeat(43)}` };
  let click;
  for (const source of ["pixel", "webhook"]) {
    const redirect = await request("/r/abcdefghijkl", "GET", undefined, null, cookie);
    assert.equal(redirect.status, 302);
    click = new URL(redirect.headers.get("location")).searchParams.get("sp_click");
    assert.equal(new URL(redirect.headers.get("location")).searchParams.get("utm_source"), "substack");
    const method = source === "pixel" ? "GET" : "POST";
    const path = source === "pixel" ? `/r/conversion.gif?click=${click}` : "/r/conversion";
    for (let i = 0; i < 2; i++) {
      assert.equal((await request(path, method, method === "POST" ? { click } : undefined, null, { Authorization: `Bearer ${key}` })).status, 200);
    }
  }
  const capture = await request("/api/public/leads/form", "POST", { name: "Prospect", email: "prospect@example.com", sp_click: click }, null);
  assert.equal(capture.status, 201);
  const { lead } = await capture.json();
  assert.equal(lead.campaign_id, "campaign");
  await flush();
  const sent = (host) => calls.filter(({ url }) => url.host === host).map(({ options }) => JSON.parse(options.body));
  for (const host of ["www.google-analytics.com", "us.i.posthog.com", "graph.facebook.com", "business-api.tiktok.com"]) assert.equal(sent(host).length, 4, host);
  assert.equal(sent("graph.facebook.com")[0].data[0].event_source_url, "https://example.com/target");
  assert.equal(sent("business-api.tiktok.com").filter((item) => item.data[0].event === "SubmitForm").length, 2);
  assert.deepEqual(sent("api.resend.com").map((item) => item.email ?? item.to[0]).sort(), ["owner@example.com", "prospect@example.com"]);
  const webhooks = sent("hooks.example.com");
  assert.equal(webhooks.filter(({ event }) => event === "click").length, 2);
  assert.equal(webhooks.filter(({ event }) => event === "conversion").length, 2);
  assert.equal(webhooks.find(({ event }) => event === "lead").data.email, "prospect@example.com");
  assert.equal(webhooks.find(({ event }) => event === "lead").data.campaignId, lead.campaign_id);
  await save("webhook", { ...configs.webhook, events: [] });
  assert.equal((await request("/r/abcdefghijkl", "GET", undefined, null)).status, 302);
  await flush();
  assert.equal(sent("hooks.example.com").length, 5);
  assert.equal((await request("/r/mnopqrstuvwx", "GET", undefined, null, cookie)).status, 302);
  await flush();
  const posthog = sent("us.i.posthog.com");
  const owner = posthog.filter(({ api_key }) => api_key === configs.posthog.apiKey);
  const other = posthog.find(({ api_key }) => api_key === "phc_OTHER1234");
  assert.equal(new Set(owner.slice(0, 4).map(({ properties }) => properties.distinct_id)).size, 1);
  assert.notEqual(other.properties.distinct_id, owner[0].properties.distinct_id);
});

test("Vercel delegates connector work to waitUntil and awaits it only without a runtime hook", async (t) => {
  const symbol = Symbol.for("@vercel/request-context");
  const previous = Object.getOwnPropertyDescriptor(globalThis, symbol);
  t.after(() => previous ? Object.defineProperty(globalThis, symbol, previous) : delete globalThis[symbol]);
  const registered = [];
  const runtime = { waitUntil(promise) { assert.equal(this, runtime); registered.push(promise); } };
  Object.defineProperty(globalThis, symbol, { configurable: true, value: { get: () => runtime } });
  let work = Promise.withResolvers();
  t.mock.method(app, "fetch", async (_request, _env, ctx) => {
    ctx.waitUntil(work.promise);
    return new Response(null, { status: 302, headers: { Location: "https://example.com" } });
  });
  const request = new Request(origin + "/api/health");
  let status;
  const response = handleVercelRequest(request, {}).then((result) => { status = result.status; return result; });
  await setImmediate();
  assert.equal(registered[0], work.promise);
  assert.equal(status, 302);
  work.resolve();
  assert.equal((await response).status, 302);

  delete globalThis[symbol];
  work = Promise.withResolvers();
  let returned = false;
  const fallback = handleVercelRequest(request, {}).then((result) => { returned = true; return result; });
  await setImmediate();
  assert.equal(returned, false);
  work.resolve();
  assert.equal((await fallback).status, 302);
});
