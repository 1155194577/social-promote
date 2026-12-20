import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { unstable_splitSqlQuery } from "wrangler";
import { compareConversions } from "../worker/experiment-math.ts";

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler"));
const { build } = wranglerRequire("esbuild");
const { Miniflare, Response, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const base = "http://localhost:8787";
const geo = { country: "JP", region: "Tokyo", city: "Tokyo" };
const ua = "Mozilla/5.0 (Linux; Android 15; Mobile) Chrome/142.0.0.0 Mobile Safari/537.36";

test("Worker E2E: traction, CSV, conversions, engagement and A/B tracking", { timeout: 45000 }, async (t) => {
  const bundle = await build({ entryPoints: ["worker/index.ts"], bundle: true, platform: "browser", format: "esm", write: false });
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    script: bundle.outputFiles[0].text, modules: true, compatibilityDate: "2025-12-01",
    cf: false,
    d1Databases: { DB: "traction-e2e" },
    bindings: { SITE_URL: base, LOCAL_FIXTURES: "true", SOCIAL_TOKEN_KEY: Buffer.alloc(32, 17).toString("base64url") },
    async outboundService(request) {
      const url = new URL(request.url);
      calls.push(url.pathname);
      assert.equal(url.hostname, "www.googleapis.com");
      assert.equal(request.headers.get("Authorization"), "Bearer fixture-token");
      if (url.pathname.endsWith("/videos")) return Response.json({ items: [{ statistics: { likeCount: "12", commentCount: "2", viewCount: "500" } }] });
      return Response.json({ items: [{
        snippet: { topLevelComment: { id: "top", snippet: { authorDisplayName: "Alex", textOriginal: "Great video", publishedAt: "2025-11-04T01:00:00Z" } } },
        replies: { comments: [{ id: "reply", snippet: { authorDisplayName: "Rae",
          textDisplay: url.searchParams.get("textFormat") === "plainText" ? "Thanks & welcome!" : "Thanks &amp; welcome!",
          publishedAt: "2025-11-05T01:00:00Z" } }] },
      }] });
    },
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(dir)).sort()) {
    const sql = await readFile(new URL(name, dir), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }
  const send = (path, { cookie, data, headers, method, cf } = {}) => mf.dispatchFetch(`${base}${path}`, {
    method: method ?? (data ? "POST" : "GET"),
    redirect: "manual",
    headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...(data ? { "Content-Type": "application/json" } : {}), ...headers },
    body: data ? JSON.stringify(data) : undefined, cf,
  });
  const check = async (path, options, status) => {
    const response = await send(path, options);
    assert.equal(response.status, status, `${path}: ${response.status === status ? "" : await response.clone().text()}`);
    return response;
  };
  const json = async (...args) => (await check(...args)).json();
  const cookieOf = (response) => response.headers.get("set-cookie").split(";", 1)[0];
  const owner = cookieOf(await check("/api/auth/signup", { data: { email: "owner@example.com", password: "test-password-strong" } }, 201));
  const other = cookieOf(await check("/api/auth/signup", { data: { email: "other@example.com", password: "test-password-strong" } }, 201));
  const { campaign } = await json("/api/campaigns", { cookie: owner, data: { title: "Experiment", url: "https://example.com/?keep=1", description: "Example test." } }, 201);
  const x = campaign.posts.find((post) => post.platform === "x");
  const manual = campaign.posts.find((post) => post.platform === "whatsapp");
  const youtube = campaign.posts.find((post) => post.platform === "youtube");
  const create = `/api/campaigns/${x.id}/experiment`;
  await check(create, { cookie: other, data: { hook: "Different", body: "Try it" } }, 404);
  const { variant } = await json(create, { cookie: owner, data: { hook: "Different", body: "Try it" } }, 201);
  assert.notEqual(variant.trackedUrl, x.trackedUrl);
  assert.equal((await json("/api/campaigns", { cookie: owner }, 200)).campaigns[0].posts.find((post) => post.id === x.id).alternate.trackedUrl, variant.trackedUrl);
  const aLink = new URL(x.trackedUrl).pathname;
  const bLink = new URL(variant.trackedUrl).pathname;
  const first = await check(aLink + "?utm_source=reddit", { cf: geo, headers: { "user-agent": ua, referer: "https://source.example/path?secret=omit" } }, 302);
  const target = new URL(first.headers.get("location"));
  assert.equal(target.searchParams.get("utm_source"), "reddit");
  assert.equal(target.searchParams.get("utm_content"), aLink.split("/").at(-1));
  assert.equal(target.searchParams.get("keep"), "1");
  await check(aLink, { cf: geo, cookie: cookieOf(first), headers: { "user-agent": ua } }, 302);
  const bClick = await check(bLink, { cf: { country: "BR" }, headers: { "user-agent": ua } }, 302);
  await check(bLink, { method: "HEAD", cf: geo }, 302);
  const bToken = new URL(bClick.headers.get("location")).searchParams.get("sp_click");
  const aToken = target.searchParams.get("sp_click");
  await check(`/r/conversion.gif?click=${aToken}`, {}, 200);
  await check("/r/conversion", { data: { click: bToken } }, 401);
  const { key } = await json("/api/traction/conversion-key", { cookie: owner, data: { campaignId: campaign.id } }, 200);
  for (let i = 0; i < 2; i++) {
    await check("/r/conversion", { data: { click: bToken }, headers: { Authorization: `Bearer ${key}` } }, 200);
  }
  await check(`/r/conversion.gif?click=${bToken}`, {}, 200);
  const stats = await json("/api/traction", { cookie: owner }, 200);
  assert.deepEqual([stats.clicks, stats.visitors, stats.repeats, stats.conversions], [3, 2, 1, 2]);
  assert.deepEqual(stats.countries, [{ label: "JP", clicks: 2 }, { label: "BR", clicks: 1 }]);
  assert.deepEqual(stats.platforms, [{ platform: "x", clicks: 2 }, { platform: "reddit", clicks: 1 }]);
  assert.deepEqual(stats.devices, [{ label: "Mobile", clicks: 3 }]);
  assert.equal(stats.systems[0].label, "Android");
  assert.equal(stats.browsers[0].label, "Chrome");
  assert.equal(stats.hourly[0].clicks, 3);
  assert.equal(stats.timeline[0].clicks, 3);
  assert.deepEqual(stats.posts.map(({ variant, hook, code, clicks }) => ({ variant, hook, code, clicks })), [
    { variant: "A", hook: x.hook, code: aLink.split("/").at(-1), clicks: 2 },
    { variant: "B", hook: "Different", code: bLink.split("/").at(-1), clicks: 1 },
  ]);
  const csv = await (await check("/api/traction/export.csv", { cookie: owner }, 200)).text();
  assert.match(csv, /"JP","Tokyo","Tokyo","source\.example","Mobile","Android","Chrome","0","1"/);
  assert.doesNotMatch(csv, /secret=omit|sp_click/);
  await check("/api/traction/export.pdf", {}, 401);
  const pdfResponse = await check("/api/traction/export.pdf", { cookie: owner }, 200);
  assert.equal(pdfResponse.headers.get("content-type"), "application/pdf");
  assert.equal(pdfResponse.headers.get("content-disposition"), 'attachment; filename="traction-report.pdf"');
  const pdfText = Buffer.from(await pdfResponse.arrayBuffer()).toString("latin1");
  assert.ok(pdfText.startsWith("%PDF-1.4\n"));
  assert.ok(pdfText.trimEnd().endsWith("%%EOF"));
  assert.match(pdfText, /owner@example\.com/);
  assert.match(pdfText, /Japan/);
  assert.match(pdfText, /Brazil/);
  assert.match(pdfText, /source\.example/);
  assert.match(pdfText, /Experiment/);
  const otherPdfText = Buffer.from(await (await check("/api/traction/export.pdf", { cookie: other }, 200)).arrayBuffer()).toString("latin1");
  assert.doesNotMatch(otherPdfText, /source\.example|owner@example\.com/);
  assert.equal((await json("/api/traction", { cookie: other }, 200)).clicks, 0);

  const manualEntry = await json("/api/engagement", { cookie: owner, data: { postId: manual.id, likes: 3, author: "Sam", comment: "Manual note" } }, 201);
  const bEntry = await json("/api/engagement", { cookie: owner, data: { postId: x.id, variant: "B", views: 42 } }, 201);
  await check(`/api/engagement/${bEntry.id}`, { cookie: other, method: "PATCH", data: { likes: 9 } }, 404);
  await check(`/api/engagement/${manualEntry.id}`, { cookie: owner, method: "PATCH", data: { shares: 1 } }, 200);
  assert.deepEqual(await json(`/api/engagement/${manualEntry.id}/sync`, { cookie: owner, method: "POST" }, 200), { status: "manual" });
  const entry = await json("/api/engagement", { cookie: owner, data: { postId: youtube.id, externalId: "12345678901" } }, 201);
  assert.deepEqual(await json(`/api/engagement/${entry.id}/sync`, { cookie: owner, method: "POST" }, 200), { status: "needs_connection" });
  await check("/api/engagement/accounts/youtube", { cookie: owner, method: "PUT", data: { accessToken: "fixture-token" } }, 200);
  const connected = await json("/api/engagement/accounts", { cookie: owner }, 200);
  assert.deepEqual(connected.connected, ["youtube"]);
  assert.doesNotMatch(JSON.stringify(connected), /fixture-token/);
  const storedToken = await db.prepare("SELECT token FROM analytics_connections WHERE platform = 'youtube'").first("token");
  assert.notEqual(storedToken, "fixture-token");
  await db.prepare("UPDATE publications SET checked_at = 0 WHERE id = ?").bind(entry.id).run();
  assert.deepEqual(await json(`/api/engagement/${entry.id}/sync`, { cookie: owner, method: "POST" }, 200), { status: "synced" });
  assert.deepEqual(calls, ["/youtube/v3/videos", "/youtube/v3/commentThreads"]);
  const engagement = await json("/api/engagement", { cookie: owner }, 200);
  assert.deepEqual(engagement.totals, { likes: 15, comments: 2, shares: 1, views: 542 });
  assert.ok(engagement.feed.some((item) => item.body === "Manual note"));
  const thread = await json(`/api/engagement?publicationId=${entry.id}`, { cookie: owner }, 200);
  assert.equal(thread.feed.find((item) => item.id === "reply").parent_id, "top");
  assert.equal(thread.feed.find((item) => item.id === "reply").body, "Thanks & welcome!");
  assert.deepEqual((await json("/api/engagement", { cookie: other }, 200)).feed, []);
  await db.batch(Array.from({ length: 60 }, (_, i) =>
    db.prepare("INSERT INTO publications (id, post_id, variant, created_at) VALUES (?, ?, 'A', unixepoch() + 1)")
      .bind(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, manual.id)));
  const firstPage = await json("/api/engagement", { cookie: owner }, 200);
  assert.equal(firstPage.publications.length, 60);
  assert.ok(firstPage.publications.every((post) => post.id !== manualEntry.id));
  const nextPage = await json(`/api/engagement?after=${encodeURIComponent(firstPage.next)}`, { cookie: owner }, 200);
  assert.equal(nextPage.next, null);
  assert.equal(nextPage.publications.length, 3);
  assert.deepEqual(nextPage.totals, firstPage.totals);
  assert.ok(nextPage.publications.some((post) => post.id === manualEntry.id));
  await check(`/api/engagement/${manualEntry.id}`, { cookie: owner, method: "PATCH", data: { likes: 4 } }, 200);
  const olderFeed = await json(`/api/engagement?publicationId=${manualEntry.id}`, { cookie: owner }, 200);
  assert.equal(olderFeed.publications[0].likes, 4);
  assert.equal(olderFeed.feed[0].body, "Manual note");

  const comparison = await json(`/api/experiments/${x.id}`, { cookie: owner }, 200);
  assert.deepEqual([comparison.a.clicks, comparison.a.visitors, comparison.a.converted], [2, 1, 1]);
  assert.deepEqual([comparison.b.clicks, comparison.b.visitors, comparison.b.converted, comparison.b.metrics.views], [1, 1, 1, 42]);
  assert.deepEqual(comparison.result, { rateA: 1, rateB: 1, lift: 0, confidence: null, winner: null });

  const apiKey = await json("/api/api-keys", { cookie: owner, data: { name: "Combined API test" } }, 201);
  const agent = { headers: { Authorization: `Bearer ${apiKey.value}` } };
  const agentCampaigns = await json("/api/v1/campaigns", agent, 200);
  assert.equal(agentCampaigns.campaigns[0].posts.find((post) => post.id === x.id).alternate.trackedUrl, variant.trackedUrl);
  const agentStats = await json("/api/v1/traction", agent, 200);
  assert.deepEqual(agentStats.countries, stats.countries);
  assert.equal(agentStats.conversions, 2);

  await t.test("posting-window bandits keep the original and two evergreen links separate", async () => {
    const { campaign: trial } = await json("/api/campaigns", { cookie: owner, data: { title: "Repost windows", url: "https://example.com" } }, 201);
    const post = trial.posts.find((item) => item.platform === "x");
    const day = Math.floor(Date.now() / 86400000) * 86400 - 86400;
    await check("/api/engagement", { cookie: owner, data: { postId: post.id, publishedAt: day + 3600 } }, 201);
    const reposts = [7, 13, 19].map((hour) => ({ id: crypto.randomUUID(), time: day + hour * 3600 }));
    for (const { id, time } of reposts) {
      const status = time === day + 19 * 3600 ? "failed" : "published";
      await db.prepare(`INSERT INTO queue (id, user_id, post_id, account_id, scheduled_at, status, repost_hook)
        SELECT ?, user_id, ?, 'fixture', ?, ?, 'New hook' FROM campaigns WHERE id = ?`).bind(id, post.id, time, status, trial.id).run();
      if (status === "published") await db.prepare(`INSERT INTO publications (id, post_id, variant, published_at)
        VALUES (?, ?, 'A', ?)`).bind(id, post.id, time).run();
    }
    const links = [new URL(post.trackedUrl).pathname, ...reposts.map(({ id }) => `/r/evergreen/${id}`)];
    for (const [index, link] of links.entries()) {
      const click = await check(link, { headers: { "user-agent": ua } }, 302);
      const token = new URL(click.headers.get("location")).searchParams.get("sp_click");
      await db.prepare("UPDATE clicks SET created_at = datetime(?, 'unixepoch') WHERE event_token = ?").bind(day + 20 * 3600, token).run();
      if (index !== 2) await check(`/r/conversion.gif?click=${token}`, {}, 200);
    }
    const result = await json(`/api/decisions/bandits?campaignId=${trial.id}`, { cookie: owner }, 200);
    assert.deepEqual(result.windows.arms.map(({ clicks, conversions }) => [clicks, conversions]), [[1, 1], [1, 1], [1, 0], [0, 0]]);
    assert.equal(result.unattributedWindowClicks, 1);
  });

  await t.test("Decision Engine API uses campaign-owned attribution, queues trusted FAQs and escalates risky tickets", async () => {
    const prefix = "/api/decisions";
    for (const path of ["bandits", "lead-scores", "triage"]) await check(`${prefix}/${path}`, {}, 401);
    const { campaign: trial } = await json("/api/campaigns", { cookie: owner, data: { title: "Decisions", url: "https://example.com", description: "Bandit signals." } }, 201);
    const post = trial.posts.find((item) => item.platform === "x");
    const { variant: alternate } = await json(`/api/campaigns/${post.id}/experiment`, {
      cookie: owner, data: { hook: "New version", body: "Try our other draft." },
    }, 201);
    const day = Math.floor(Date.now() / 86400000) * 86400 - 86400 * 2;
    await db.prepare("UPDATE experiments SET created_at = datetime(?, 'unixepoch') WHERE post_id = ?").bind(day, post.id).run();
    const logged = await json("/api/engagement", { cookie: owner, data: { postId: post.id, variant: "A" } }, 201);
    await check(`/api/engagement/${logged.id}`, { cookie: owner, method: "PATCH", data: { publishedAt: day + 3600 } }, 200);
    await check("/api/engagement", { cookie: owner, data: { postId: post.id, variant: "B", publishedAt: day + 13 * 3600 } }, 201);
    await db.batch([
      ...Array.from({ length: 80 }, (_, i) => db.prepare(`INSERT INTO clicks (id, post_id, referrer, variant, platform, created_at)
        VALUES (?, ?, 'direct', ?, ?, datetime(?, 'unixepoch'))`).bind(
        i + 10000, post.id, i < 40 ? "A" : "B", i < 40 ? "reddit" : "x", day + (i < 40 ? 9 : 20) * 3600,
      )),
      db.prepare("INSERT INTO clicks (post_id, referrer, platform, created_at) VALUES (?, 'direct', 'reddit', datetime(?, 'unixepoch'))").bind(post.id, day - 1),
      db.prepare("INSERT INTO clicks (post_id, referrer, variant, device) VALUES (?, 'direct', 'B', 'Bot')").bind(post.id),
      db.prepare("INSERT INTO conversions (click_id, source) SELECT id, 'webhook' FROM clicks WHERE id BETWEEN 10000 AND 10001 OR id BETWEEN 10040 AND 10071"),
    ]);
    const bandits = `${prefix}/bandits?campaignId=${trial.id}`;
    await check(bandits, { cookie: other }, 404);
    const result = await json(bandits, { cookie: owner }, 200);
    const { arms: [a, b], estimatedLift, expectedRegretPer1000 } = result.experiments[0].bandit;
    assert.deepEqual([a.clicks, a.conversions, b.clicks, b.conversions], [40, 2, 40, 32]);
    assert.ok(b.allocation > a.allocation && b.winProbability > 0.9);
    assert.ok(estimatedLift > 0 && expectedRegretPer1000 > 0);
    assert.equal(result.platforms.arms.find((arm) => arm.id === "reddit").clicks, 41);
    assert.ok(result.platforms.arms.find((arm) => arm.id === "x").allocation > result.platforms.arms.find((arm) => arm.id === "reddit").allocation);
    assert.deepEqual(result.windows.arms.map((arm) => [arm.clicks, arm.conversions]), [[40, 2], [0, 0], [40, 32], [0, 0]]);
    assert.equal(result.unattributedWindowClicks, 1);
    await check(`/api/engagement/${logged.id}`, { cookie: owner, method: "PATCH", data: { likes: 1 } }, 200);
    const publication = `/api/engagement?publicationId=${logged.id}`;
    assert.equal((await json(publication, { cookie: owner }, 200)).publications[0].published_at, day + 3600);
    await check(`/api/engagement/${logged.id}`, { cookie: owner, method: "PATCH", data: { publishedAt: null } }, 200);
    assert.equal((await json(publication, { cookie: owner }, 200)).publications[0].published_at, null);
    assert.equal((await json(bandits, { cookie: owner }, 200)).unattributedWindowClicks, 41);

    const initial = await check(new URL(post.trackedUrl).pathname, { cf: geo, headers: { "user-agent": ua } }, 302);
    const initialToken = new URL(initial.headers.get("location")).searchParams.get("sp_click");
    await db.prepare("UPDATE clicks SET created_at = datetime('now', '-2 hours') WHERE event_token = ?").bind(initialToken).run();
    const recent = await check(new URL(alternate.trackedUrl).pathname, { cf: geo, cookie: cookieOf(initial), headers: { "user-agent": ua } }, 302);
    const hot = { name: "Hot lead", email: "hot@example.com", campaignId: trial.id, targetCountry: "JP", value: 6000, clickToken: new URL(recent.headers.get("location")).searchParams.get("sp_click") };
    await check("/api/crm/leads", { cookie: other, data: hot }, 404);
    await check("/api/crm/leads", { cookie: owner, data: { name: "Cold lead", email: "cold@example.com", value: 10000, currency: "JPY" } }, 201);
    const { deal: hotDeal } = await json("/api/crm/leads", { cookie: owner, data: hot }, 201);
    const { leads } = await json(`${prefix}/lead-scores`, { cookie: owner }, 200);
    assert.deepEqual(leads.map((lead) => lead.name), ["Hot lead", "Cold lead"]);
    assert.deepEqual([leads[0].signals.clickDepth, leads[0].signals.repeatVisits, leads[0].signals.country], [2, 1, "JP"]);
    assert.equal(leads[0].nextAction, "Follow up today");
    assert.equal(leads[0].reasons.length, 6);
    assert.equal(leads[1].signals.dealValue, null);
    await check(`/api/crm/deals/${hotDeal.id}`, { cookie: owner, method: "PATCH", data: { value: 200 } }, 200);
    const updated = await json(`${prefix}/lead-scores`, { cookie: owner }, 200);
    assert.equal(updated.leads[0].score, leads[0].score - 20);
    assert.deepEqual((await json(`${prefix}/lead-scores`, { cookie: other }, 200)).leads, []);

    const triage = `${prefix}/triage`;
    const data = { subject: "Help", message: "How does link tracking work?" };
    const submit = async (overrides = {}) => (await json(triage, { cookie: owner, data: { ...data, ...overrides } }, 201)).ticket;
    assert.equal((await submit()).disposition, "auto_queued");
    assert.equal((await submit({ message: "Why is my custom setup behaving like this?" })).disposition, "human_escalation");
    assert.equal((await submit({ subject: "This is unacceptable" })).sentiment, "frustrated");
    assert.equal((await submit({ dealValue: 5000 })).reply, null);
    await check(triage, { cookie: owner, method: "PATCH", data: { threshold: 0.99 } }, 200);
    assert.deepEqual((await submit()).reasons, ["FAQ match below threshold"]);
    const inbox = await json(triage, { cookie: owner }, 200);
    assert.equal(inbox.threshold, 0.99);
    assert.equal(inbox.tickets.filter((ticket) => ticket.disposition === "auto_queued").length, 1);
    assert.deepEqual(await json(triage, { cookie: other }, 200), { threshold: 0.9, highValue: 5000, tickets: [] });
  });
});

test("conversion winner requires sufficient sample and confidence", () => {
  assert.equal(compareConversions(12, 16, 8, 20).confidence, null);
  assert.equal(compareConversions(10, 100, 32, 100).winner, "B");
  assert.equal(compareConversions(25, 100, 24, 100).winner, null);
  assert.equal(compareConversions(0, 10, 4, 10).lift, null);
});
