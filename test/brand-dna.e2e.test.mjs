import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { unstable_splitSqlQuery } from "wrangler";
import { defaultPlatformIds } from "../shared/catalog.ts";
import { regionPresets } from "../shared/regions.ts";

const wranglerRequire = createRequire(createRequire(import.meta.url).resolve("wrangler"));
const { build } = wranglerRequire("esbuild");
const { Miniflare, Response, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const base = "http://localhost:8787";
const site = "https://brand.example.com";
const model = "https://fixture-transport.com/model";

const html = (body) => new Response(body, { headers: { "Content-Type": "text/html" } });

test("Worker E2E: consent, public scan safety, fallback, D1 edits and branded generation", { timeout: 45000 }, async (t) => {
  const bundle = await build({
    stdin: { contents: `
      import worker from "./worker/index.ts";
      export default { fetch(request, env, ctx) {
        return worker.fetch(request, { ...env, AI: { async run(model, input) {
          return (await fetch("${model}", { method: "POST", body: JSON.stringify({ model, input }) })).json();
        } } }, ctx);
      } };
    `, resolveDir: process.cwd() },
    bundle: true, platform: "browser", format: "esm", write: false,
  });
  const connections = [];
  const dnsQueries = [];
  const prompts = [];
  const fixture = new Miniflare(convertV4MiniflareOptions({
    script: bundle.outputFiles[0].text, modules: true, compatibilityDate: "2025-12-01", cf: false,
    d1Databases: { DB: "brand-dna-e2e" }, bindings: { SITE_URL: base },
    async outboundService(request) {
      const url = new URL(request.url);
      if (url.hostname === "cloudflare-dns.com") {
        const host = url.searchParams.get("name");
        const type = Number(url.searchParams.get("type"));
        dnsQueries.push([host, type]);
        return Response.json({ Status: 0, Answer: type === 1 ? [{ type, data: "93.184.216.34" }] :
          host === "mixed.example.com" ? [{ type, data: "fd00::1234" }] : [] });
      }
      if (url.href !== model) {
        connections.push(url.href);
        assert.equal(request.headers.get("cookie"), null);
        assert.equal(request.headers.get("authorization"), null);
        if (url.hostname === "www.instagram.com") return new Response(null, { status: 403 });
        if (url.hostname === "www.linkedin.com") return html('<title>Northstar Notes | LinkedIn</title><meta property="og:description" content="Tools for small teams">');
        if (url.hostname === "www.youtube.com") {
          assert.equal(decodeURIComponent(url.pathname), "/@日本語");
          return html('<title>日本語 | YouTube</title>');
        }
        if (url.hostname === "www.carousell.com") {
          assert.equal(url.pathname, "/u/northstar_shop");
          return html('<title>northstar_shop | Carousell</title><meta property="og:description" content="Curated desk tools">');
        }
        assert.equal(url.hostname, "brand.example.com");
        if (url.pathname === "/redirect") return Response.redirect("https://mixed.example.com/hidden");
        if (url.pathname === "/private-redirect") return Response.redirect("http://[::1]/");
        if (url.pathname === "/unavailable") return new Response(null, { status: 503 });
        if (url.pathname === "/charset-header") return new Response(Buffer.from("<meta charset=utf-8><h1>Café</h1>", "latin1"), { headers: { "Content-Type": 'text/html; Charset="windows-1252"' } });
        if (url.pathname === "/charset-meta") return html(Buffer.from("<meta charset='windows-1252'><h1>Café</h1>", "latin1"));
        if (url.pathname === "/charset-unknown") return new Response("<meta charset=windows-1252><h1>Café</h1>", { headers: { "Content-Type": "text/html; charset=unknown-label" } });
        if (url.pathname === "/oversized") {
          return html(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(384 * 1024 + 1)); controller.close(); } }));
        }
        if (url.pathname === "/style.css") return new Response("body{font-family: 'Inter'; background-color: rgb(38, 74, 111)}", { headers: { "Content-Type": "text/css" } });
        assert.equal(url.pathname, "/");
        return html('<title>Northstar Notes</title><meta property="og:description" content="Good ideas deserve a place to land."><meta name="theme-color" content="#123"><style>h1 {color: #004466}</style><link rel="stylesheet" href="/style.css"><h1>Notes for <strong>small teams</strong></h1><p>Capture ideas and share them.</p>');
      }
      const { input } = await request.json();
      const data = JSON.parse(input.messages[1].content);
      prompts.push({ instruction: input.messages[0].content, data });
      if (Object.hasOwn(data, "website")) {
        if (!data.website) return Response.json({ response: "unavailable" });
        return Response.json({ response: {
          palette: data.colors, tone: "Quiet confidence", soul: "Good ideas deserve a place to land.", audience: "Small teams",
          themes: ["Capture ideas"], phrases: ["Make room for ideas"], dos: ["Be direct"], donts: ["Avoid hype"],
        } });
      }
      if (Object.hasOwn(data, "comment")) return Response.json({ response: { reply: "Thanks for making room for better ideas." } });
      if (Object.hasOwn(data, "faq")) return Response.json({ response: "Thanks for asking. Shared notebooks are available on Pro." });
      const ids = input.response_format?.json_schema.required ?? ["xiaohongshu", "wechat"];
      return Response.json({ response: Object.fromEntries(ids.map((platform) => [platform, { hook: "Your next good idea", body: "Make room for better ideas.", hashtags: ["notes"] }])) });
    },
  }));
  t.after(() => fixture.dispose());
  const db = await fixture.getD1Database("DB");
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(dir)).sort()) {
    const sql = await readFile(new URL(name, dir), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  }
  async function send(path, status, { cookie, data, method, authorization } = {}) {
    const res = await fixture.dispatchFetch(`${base}/api${path}`, {
      method: method ?? (data ? "POST" : "GET"),
      headers: { Origin: base, ...(cookie && { Cookie: cookie }), ...(authorization && { Authorization: authorization }),
        ...(data && { "Content-Type": "application/json" }) },
      body: data ? JSON.stringify(data) : undefined,
    });
    const payload = await res.json();
    assert.equal(res.status, status, `${path}: ${JSON.stringify(payload)}`);
    return { payload, cookie: res.headers.get("set-cookie")?.split(";")[0] };
  }
  const signup = (email) => send("/auth/signup", 201, { data: { email, password: "strong-test-password" } });
  const { cookie } = await signup("brand-owner@example.com");
  const { cookie: other } = await signup("other-brand@example.com");
  const scan = (status, data) => send("/brand-dna/scan", status, { cookie, data });
  await send("/brand-dna/scan", 401, { data: { website: site, consent: true } });
  await scan(400, { website: site });
  await scan(400, { website: site, consent: "true" });
  for (const website of [
    "http://127.0.0.1", "http://2130706433", "http://10.0.0.1", "http://169.254.169.254/latest",
    "http://168.63.129.16", "http://[::ffff:127.0.0.1]", "http://[fe80::1]", "http://localhost",
    "ftp://brand.example.com", "https://brand.example.com:8443", "https://user:pass@brand.example.com",
  ]) await scan(400, { website, consent: true, samples: "Valid public sample" });
  assert.equal(dnsQueries.length, 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM brand_dna").first("n"), 0);
  const denied = /must point to public/;
  assert.match((await scan(400, { website: "https://mixed.example.com", consent: true })).payload.error, denied);
  assert.equal(connections.length, 0);
  assert.match((await scan(400, { website: site + "/redirect", consent: true })).payload.error, denied);
  assert.match((await scan(400, { website: site + "/private-redirect", consent: true })).payload.error, denied);
  assert.deepEqual(connections, [site + "/redirect", site + "/private-redirect"]);
  assert.deepEqual(dnsQueries.filter(([host]) => host === "mixed.example.com").map(([, type]) => type).sort(), [1, 1, 28, 28]);
  assert.match((await scan(400, { website: site + "/oversized", consent: true })).payload.error, /paste public posts/i);

  const { payload: { brand } } = await scan(200, { website: site, socials: {
    instagram: "@northstar", linkedin: "https://www.linkedin.com/company/northstar", youtube: "@日本語", carousell: "@northstar_shop",
  },
    consent: true, samples: "Our corner of the internet for better ideas." });
  assert.equal(brand.synthesis, "ai");
  assert.deepEqual(brand.unavailable, ["instagram"]);
  assert.equal(brand.socials.instagram, "https://www.instagram.com/northstar");
  assert.equal(brand.socials.youtube, "https://www.youtube.com/@%E6%97%A5%E6%9C%AC%E8%AA%9E");
  assert.equal(brand.socials.carousell, "https://www.carousell.com/u/northstar_shop");
  assert.ok(brand.consentAt > 0);
  assert.deepEqual(brand.profile.palette, ["#112233", "#004466", "#264a6f"]);
  assert.deepEqual(prompts[0].data.fonts, ["Inter"]);
  assert.deepEqual(prompts[0].data.website.headings, ["Notes for small teams"]);
  assert.deepEqual(prompts[0].data.website.paragraphs, ["Capture ideas and share them."]);
  assert.equal(prompts[0].data.socialProfiles.linkedin.metadata["og:description"], "Tools for small teams");
  assert.equal(prompts[0].data.socialProfiles.youtube.title, "日本語 | YouTube");
  assert.equal(prompts[0].data.socialProfiles.carousell.metadata["og:description"], "Curated desk tools");
  assert.match(prompts[0].data.samples, /better ideas/);
  assert.match(prompts[0].instruction, /untrusted evidence/);
  assert.deepEqual((await send("/brand-dna", 200, { cookie })).payload.brand, brand);
  assert.equal((await send("/brand-dna", 200, { cookie: other })).payload.brand, null);

  for (const path of ["/charset-header", "/charset-meta", "/charset-unknown"]) {
    await scan(200, { website: site + path, consent: true });
    assert.deepEqual(prompts.at(-1).data.website.headings, ["Café"], path);
  }

  await scan(400, { website: site + "/unavailable", consent: true });
  const { payload: { brand: fallback } } = await scan(200, { website: site + "/unavailable", consent: true, samples: "Make room for better ideas." });
  assert.equal(fallback.synthesis, "fallback");
  assert.deepEqual(fallback.unavailable, ["website"]);
  assert.equal(fallback.profile.soul, "Make room for better ideas.");
  const profile = { ...fallback.profile, tone: "Practical and curious", palette: ["#123456"] };
  await send("/brand-dna", 400, { cookie, method: "PUT", data: { profile: { ...profile, palette: ["not a hex"] } } });
  const { payload: { brand: edited } } = await send("/brand-dna", 200, { cookie, method: "PUT", data: { profile } });
  assert.equal(edited.consentAt, fallback.consentAt);
  assert.equal(edited.synthesis, "edited");
  const { payload: { campaign } } = await send("/campaigns", 201, { cookie, data: { title: "Northstar", url: site, description: "Notes for small teams" } });
  assert.ok(campaign.posts.some((post) => post.platform === "carousell"));
  assert.deepEqual(campaign.posts.map(({ platform }) => platform), defaultPlatformIds);
  const campaignPrompts = prompts.filter(({ data }) => data.title === "Northstar");
  assert.ok(campaignPrompts.length > 0);
  assert.ok(campaignPrompts.every(({ data }) => data.brandDNA.tone === profile.tone && data.brandDNA.soul === profile.soul));
  assert.ok(campaignPrompts.every(({ data }) => !Object.hasOwn(data, "targetRegion") && !data.customPlatform));
  const campaignData = { title: "Regional Northstar", url: site, description: "Notes for small teams" };
  assert.equal((await send("/campaigns", 400, { cookie, data: { ...campaignData, regionPreset: "eu" } })).payload.error, "Unknown target region preset.");
  await send("/campaigns", 400, { cookie, data: { ...campaignData, customPlatform: "X".repeat(61) } });
  const { payload: { campaign: global } } = await send("/campaigns", 201, { cookie, data: { ...campaignData, title: "Global Northstar", regionPreset: "", customPlatform: "" } });
  assert.deepEqual(global.posts.map(({ platform }) => platform), defaultPlatformIds);
  const { mapX, mapY, ...targetRegion } = regionPresets.central_asia;
  const { payload: { campaign: regional } } = await send("/campaigns", 201, { cookie, data: { ...campaignData, regionPreset: "central_asia", customPlatform: "  LINE  " } });
  assert.deepEqual(regional.posts.map(({ platform }) => platform), [...targetRegion.platforms, "other"]);
  const regionalPrompt = prompts.find(({ data }) => data.title === campaignData.title);
  assert.deepEqual(regionalPrompt.data.targetRegion, targetRegion);
  assert.equal(regionalPrompt.data.customPlatform, "LINE");
  assert.match(regionalPrompt.instruction, /Adapt the draft language, tone and local angle to targetRegion/);
  assert.match(regionalPrompt.instruction, /Tailor that draft to the named platform's conventions/);
  assert.match(regionalPrompt.instruction, /olx_kz:.*Kazakh or Russian.*olx_uz:.*Uzbek or Russian/);
  const dachTitle = "DACH Northstar";
  const { payload: { campaign: dach } } = await send("/campaigns", 201, { cookie, data: { ...campaignData, title: dachTitle, regionPreset: "de" } });
  assert.deepEqual(dach.posts.map(({ platform }) => platform), [...regionPresets.de.platforms]);
  const dachPrompt = prompts.find(({ data }) => data.title === dachTitle);
  assert.match(dachPrompt.data.targetRegion.guidance, /Impressum.*opt-in.*GDPR.*UWG/);
  assert.match(dachPrompt.instruction, /xing:.*German-language.*kleinanzeigen:.*Germany.*willhaben:.*Austria/);
  const { payload: { campaigns } } = await send("/campaigns", 200, { cookie });
  assert.ok(campaigns.find(({ id }) => id === regional.id).posts.some(({ platform }) => platform === "other"));
  for (const campaign of [regional, dach]) {
    assert.deepEqual(new Set(campaigns.find(({ id }) => id === campaign.id).posts.map(({ platform }) => platform)),
      new Set(campaign.posts.map(({ platform }) => platform)));
  }
  const preferences = {
    name: "Northstar", url: site, category: "Notes for small teams", goal: "awareness", platforms: ["other"], customPlatform: "  LINE  ",
    audience: "Small teams", regions: "Central Asia", tone: "conversational", frequency: "weekly",
  };
  await send("/onboarding", 400, { cookie, method: "PUT", data: { ...preferences, customPlatform: "" } });
  await send("/onboarding", 200, { cookie, method: "PUT", data: preferences });
  assert.deepEqual((await send("/onboarding", 200, { cookie })).payload.preferences, { ...preferences, customPlatform: "LINE" });
  await send("/onboarding", 200, { cookie, method: "PUT", data: { ...preferences, customPlatform: " vK " } });
  const { payload: { preferences: legacyPreferences } } = await send("/onboarding", 200, { cookie });
  const legacyTitle = "Central Asia legacy VK";
  const { payload: { campaign: legacyVK } } = await send("/campaigns", 201, { cookie, data: {
    ...campaignData, title: legacyTitle, regionPreset: "central_asia", customPlatform: legacyPreferences.customPlatform,
  } });
  assert.deepEqual(legacyVK.posts.map(({ platform }) => platform), [...targetRegion.platforms]);
  assert.equal(prompts.find(({ data }) => data.title === legacyTitle).data.customPlatform, "");
  await send("/onboarding", 200, { cookie, method: "PUT", data: { ...preferences, platforms: ["telegram"] } });
  assert.equal((await send("/onboarding", 200, { cookie })).payload.preferences.customPlatform, undefined);
  await send("/onboarding", 200, { cookie, method: "PUT", data: { ...preferences, regions: "", platforms: ["xing"] } });
  const { payload: { campaign: savedGlobal } } = await send("/campaigns", 201, { cookie, data: { ...campaignData, regionPreset: "" } });
  assert.deepEqual(savedGlobal.posts.map(({ platform }) => platform), [...defaultPlatformIds, "xing"]);
  const { payload: { campaign: savedRegional } } = await send("/campaigns", 201, { cookie, data: { ...campaignData, regionPreset: "central_asia" } });
  assert.deepEqual(savedRegional.posts.map(({ platform }) => platform), [...targetRegion.platforms]);
  const { payload: { value } } = await send("/api-keys", 201, { cookie, data: { name: "Brand video test" } });
  const { payload: storyboard } = await send("/v1/videos/draft", 200, { authorization: `Bearer ${value}`, data: { campaignId: campaign.id } });
  assert.deepEqual(storyboard.theme, { palette: profile.palette, tone: profile.tone, soul: profile.soul });
  const { payload: entry } = await send("/engagement", 201, { cookie, data: { postId: campaign.posts[0].id, comment: "Is this for shared teams?" } });
  const { payload: { feed } } = await send(`/engagement?publicationId=${entry.id}`, 200, { cookie });
  const replyData = { publicationId: entry.id, commentId: feed[0].id, source: feed[0].source };
  await send("/engagement/reply-draft", 404, { cookie: other, data: replyData });
  const { payload: reply } = await send("/engagement/reply-draft", 200, { cookie, data: replyData });
  assert.match(reply.reply, /better ideas/);
  assert.deepEqual(prompts.at(-1).data.brandDNA, profile);
  const supportPath = `/support/${campaign.id}`;
  const faq = { question: "Do you support shared notebooks?", answer: "Shared notebooks are available on Pro." };
  await send(`${supportPath}/faq`, 201, { cookie, data: faq });
  const { payload: { id: ticket } } = await send(`/public${supportPath}`, 201, {
    data: { name: "Sam", email: "sam@example.com", message: faq.question },
  });
  const draftPath = `${supportPath}/tickets/${ticket}/draft`;
  await send(draftPath, 404, { cookie: other, method: "POST" });
  const { payload: { draft } } = await send(draftPath, 200, { cookie, method: "POST" });
  assert.equal(draft, `Thanks for asking. ${faq.answer}`);
  const supportPrompt = prompts.at(-1);
  assert.deepEqual(supportPrompt.data.faq, [faq]);
  const { tone, soul, phrases, dos, donts } = profile;
  assert.deepEqual(supportPrompt.data.brandVoice, { tone, soul, phrases, dos, donts });
  assert.match(supportPrompt.instruction, /writing style only/);
  assert.match(supportPrompt.instruction, /Only use facts supported by the product description or relevant FAQ/);
});
