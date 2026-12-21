import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { renderSiteMarkdown, renderSitePage, safeSiteUrl, sitePath, sitePageSavePayload, siteTemplates, slugify, starterContent } from "../shared/site-pages.ts";
import { defaultPlatformIds } from "../shared/catalog.ts";
import { hash } from "../worker/core.ts";
import { app } from "../worker/index.ts";

const origin = "https://pages.example";
const route = "/api/site-pages";
const migrationDir = new URL("../migrations/", import.meta.url);

async function setup(t, overrides = {}) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of readdirSync(migrationDir).sort()) sqlite.exec(readFileSync(new URL(name, migrationDir), "utf8"));
  sqlite.exec("INSERT INTO users (id, email, password, credits) VALUES ('owner','owner@example.com','hash',5), ('other','other@example.com','hash',5)");
  const tokens = { owner: "a".repeat(43), other: "b".repeat(43) };
  for (const [id, token] of Object.entries(tokens)) {
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(await hash(token), id, Math.floor(Date.now() / 1000) + 60);
  }
  const DB = {
    prepare(sql) {
      const prepared = sqlite.prepare(sql);
      const bind = (...values) => ({
        first: async (key) => {
          const row = prepared.get(...values);
          return key ? row?.[key] ?? null : row ?? null;
        },
        all: async () => ({ results: prepared.all(...values) }),
        run: async () => ({ meta: { changes: prepared.run(...values).changes } }),
        batchResult: () => ({ results: prepared.all(...values) }),
      });
      return { ...bind(), bind };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map((statement) => statement.batchResult());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
  };
  const env = { DB, SITE_URL: origin, ...overrides };
  const request = (path, method = "GET", data, identity = "owner", from = origin) => app.request(origin + path, {
    method, headers: {
      Origin: from,
      ...(identity && { Cookie: `__Host-promote=${tokens[identity]}` }),
      ...(data !== undefined && { "Content-Type": "application/json" }),
    }, body: data === undefined ? undefined : JSON.stringify(data),
  }, env);
  return { sqlite, request };
}

test("starter templates have distinct responsive layouts, source attribution and previews", () => {
  assert.equal(siteTemplates.filter((template) => template.kind === "landing").length, 5);
  assert.equal(siteTemplates.filter((template) => template.kind === "blog").length, 1);
  const styles = new Set();
  for (const template of siteTemplates) {
    const starter = starterContent(template.id);
    const html = renderSitePage(starter, origin, true);
    assert.match(html, /<main>/);
    assert.match(html, /name="robots" content="noindex,nofollow"/);
    assert.match(html, /width=device-width/);
    assert.match(html, /@media\(min-width:700px\)/);
    assert.ok(html.includes(template.source));
    assert.equal(template.license, "MIT");
    assert.match(template.copyright, /Start Bootstrap LLC/);
    assert.ok(starter.sections.length || starter.content_markdown.length);
    styles.add(html.match(/<style>([\s\S]*?)<\/style>/)[1]);
  }
  assert.equal(styles.size, 6);
  assert.equal(slugify("  New Ｒelease: 測試! "), "new-release-測試");
  assert.equal(slugify("?!"), "");
  assert.equal(sitePath("blog", "測試"), "/blog/%E6%B8%AC%E8%A9%A6");
});

test("Markdown emits only safe markup and public rendering includes escaped SEO and article tags", () => {
  assert.equal(renderSiteMarkdown(""), "");
  assert.equal(renderSiteMarkdown("## Heading\n\n- **bold**\n- *emphasis*\n\n1. one\n\n> quotation"),
    "<h3>Heading</h3><ul><li><strong>bold</strong></li><li><em>emphasis</em></li></ul><ol><li>one</li></ol><blockquote>quotation</blockquote>");
  for (const url of ["//example.com/", "mailto:a@example.com", "data:text/plain,hello", "https://a:b@example.com/"]) assert.equal(safeSiteUrl(url), "");
  const page = { ...starterContent("editorial"), slug: "測試", title: '<tag>&"', seo_title: 'SEO <title> "',
    seo_description: 'A \"quoted\" description', hero_image_url: "https://images.example/a.png",
    og_image_url: "https://images.example/share.png?width=1&height=2", content_markdown: "[Good](https://example.com)\n\n![An image](https://images.example/b.png)\n\n<custom-element>raw HTML</custom-element>",
    author_name: "A & B", tags: ["launch", "<tag>"], published_at: "2026-12-18T12:00:00.000Z" };
  const html = renderSitePage(page, origin);
  assert.ok(html.includes(`href="${origin}/blog/%E6%B8%AC%E8%A9%A6"`));
  assert.match(html, /SEO &lt;title&gt; &quot;/);
  assert.match(html, /A &quot;quoted&quot; description/);
  assert.match(html, /og:type" content="article"/);
  assert.match(html, /twitter:card" content="summary_large_image"/);
  assert.match(html, /share\.png\?width=1&amp;height=2/);
  assert.match(html, /article:tag" content="&lt;tag&gt;"/);
  assert.match(html, /article:published_time" content="2026-12-18T12:00:00.000Z"/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /href="https:\/\/example\.com\/"/);
  assert.match(html, /alt="An image"/);
  assert.match(html, /&lt;custom-element&gt;raw HTML/);
  assert.doesNotMatch(html, /<custom-element>/);
  assert.match(renderSitePage(starterContent("launch"), origin), /twitter:card" content="summary"/);
});

test("Markdown links and images accept balanced parentheses in URLs", () => {
  const wiki = "https://en.wikipedia.org/wiki/Foo_(bar)";
  const image = "https://images.example/Diagram_(v2_(detail)).png";
  assert.equal(renderSiteMarkdown(`Read [Foo](${wiki}) and see ![Diagram](${image}).`),
    `<p>Read <a href="${wiki}" rel="noopener noreferrer ugc">Foo</a> and see <img loading="lazy" src="${image}" alt="Diagram">.</p>`);
  assert.equal(renderSiteMarkdown(`[Incomplete](${wiki} [Next](${wiki})`),
    `<p>[Incomplete](${wiki} <a href="${wiki}" rel="noopener noreferrer ugc">Next</a></p>`);
  assert.equal(renderSiteMarkdown("[Unsafe](data:text/plain,(example))"), "<p>[Unsafe](data:text/plain,(example))</p>");
});

test("Worker authenticates CRUD, isolates owners, validates URLs, and only serves published content", async (t) => {
  const { request, sqlite } = await setup(t);
  assert.equal((await request(route, "GET", undefined, null)).status, 401);
  assert.equal((await request(route + "/templates", "GET", undefined, null)).status, 401);
  assert.equal((await (await request(route + "/templates")).json()).templates.length, 6);
  assert.deepEqual(await (await request(route)).json(), { pages: [], origin, usage: { count: 0, limit: 3, plan: "beta" } });
  assert.equal((await request(route, "POST", { kind: "blog", title: "Test" }, "owner", "https://other.example")).status, 403);
  for (const fields of [{ kind: "page" }, { template_id: "editorial" }, { hero_image_url: "data:image/png,example" }, { status: "live" }, { slug: "?!?" }, { sections: [{}, null] }]) {
    assert.equal((await request(route, "POST", { kind: "landing", title: "Test", ...fields })).status, 400);
  }
  const response = await request(route, "POST", { ...starterContent("launch"), title: "Test page", slug: "", seo_title: "Search title" });
  assert.equal(response.status, 201);
  const { page } = await response.json();
  assert.equal(page.status, "draft");
  assert.equal(page.slug, "test-page");
  assert.equal((await request("/p/test-page", "GET", undefined, null)).status, 404);
  const item = route + "/" + page.id;
  assert.equal((await request(item + "/promote", "POST")).status, 409);
  assert.equal((await (await request(item)).json()).page.sections.length, 3);
  for (const method of ["GET", "PATCH", "DELETE"]) assert.equal((await request(item, method, method === "PATCH" ? { title: "Other" } : undefined, "other")).status, 404);
  assert.deepEqual((await (await request(route, "GET", undefined, "other")).json()).pages, []);
  assert.equal((await request(route, "POST", { kind: "landing", title: "Test page" }, "other")).status, 409);
  assert.equal((await request(route, "POST", { kind: "blog", title: "Test page", status: "published" }, "other")).status, 201);
  const blog = await request("/blog/test-page", "GET", undefined, null);
  assert.equal(blog.status, 200);
  assert.match(await blog.text(), /og:type" content="article"/);
  assert.equal((await request(item, "PATCH", { kind: "blog" })).status, 400);
  const live = (await (await request(item, "PATCH", { status: "published", slug: "測試" })).json()).page;
  assert.ok(live.published_at);
  const publicUrl = sitePath("landing", live.slug);
  const publicPage = await request(publicUrl, "GET", undefined, null);
  assert.equal(publicPage.status, 200);
  assert.match(publicPage.headers.get("content-type"), /text\/html/);
  assert.match(publicPage.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(publicPage.headers.get("cache-control"), "no-store");
  assert.match(await publicPage.text(), /<title>Search title<\/title>/);
  const patched = (await (await request(item, "PATCH", { title: "Edited" })).json()).page;
  assert.equal(patched.published_at, live.published_at);
  assert.equal(patched.slug, live.slug);
  assert.equal((await request(item, "PATCH", { status: "draft" })).status, 200);
  assert.equal((await request(publicUrl, "GET", undefined, null)).status, 404);
  assert.equal((await request(item, "DELETE")).status, 204);
  assert.equal((await request(item)).status, 404);
  sqlite.prepare("DELETE FROM users WHERE id = 'other'").run();
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM site_pages").get().n, 0);
});

test("a stale editor version cannot overwrite edits from another tab", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-18T12:00:00Z") });
  const { request } = await setup(t);
  const { page } = await (await request(route, "POST", { kind: "blog", title: "Original" })).json();
  const item = route + "/" + page.id;
  const update = await request(item, "PATCH", { title: "Newer edit", expectedUpdatedAt: page.updated_at });
  assert.equal(update.status, 200);
  const { page: updated } = await update.json();
  assert.ok(updated.updated_at > page.updated_at);

  const stale = await request(item, "PATCH", { title: "Stale edit", expectedUpdatedAt: page.updated_at });
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { error: "This page was updated in another tab. Reload to see the latest changes." });
  assert.deepEqual((await (await request(item)).json()).page, updated);
});

test("unpublishing sends only status and editor version, even with invalid unsaved content", async (t) => {
  const { request } = await setup(t);
  const content = starterContent("editorial");
  const { page } = await (await request(route, "POST", { ...content, status: "published", tags: ["published-tag"] })).json();
  const item = route + "/" + page.id;
  const live = sitePath(page.kind, page.slug);
  assert.equal((await request(live, "GET", undefined, null)).status, 200);
  const unsaved = { ...content, title: "", hero_image_url: "not a valid URL" };
  assert.equal((await request(item, "PATCH", sitePageSavePayload(unsaved, "unsaved-tag", undefined, page.updated_at))).status, 400);

  const payload = sitePageSavePayload(unsaved, "unsaved-tag", "draft", page.updated_at);
  assert.deepEqual(payload, { status: "draft", expectedUpdatedAt: page.updated_at });
  const response = await request(item, "PATCH", payload);
  assert.equal(response.status, 200);
  const { page: draft } = await response.json();
  assert.equal(draft.status, "draft");
  assert.equal(draft.published_at, null);
  assert.ok(draft.updated_at > page.updated_at);
  assert.equal(draft.title, page.title);
  assert.equal(draft.hero_image_url, page.hero_image_url);
  assert.deepEqual(draft.tags, page.tags);
  assert.equal((await request(live, "GET", undefined, null)).status, 404);
  assert.equal((await request(item, "PATCH", sitePageSavePayload({ ...content, title: "After unpublishing" }, "", undefined, draft.updated_at))).status, 200);
});

test("AI drafts use the existing credit ledger and fall back without spending a generation", async (t) => {
  const { request, sqlite } = await setup(t, { AI: {
    async run(_model, input) {
      const { brief } = JSON.parse(input.messages[1].content);
      if (brief.includes("Provider error")) throw new Error("Unavailable");
      if (brief.includes("Incomplete")) return { response: "{}" };
      return { response: JSON.stringify({ title: "Draft title", summary: brief, seo_title: "Search title", seo_description: brief,
        ...(input.messages[0].content.includes("blog post") ? { content_markdown: "## Body", tags: ["product"] }
          : { sections: [{ heading: "Section", body: "Details." }], cta_label: "Read more" }),
      }) };
    },
  } });
  const draft = (kind, prompt) => request(route + "/ai-draft", "POST", { kind, prompt });
  const count = () => sqlite.prepare("SELECT COUNT(*) AS n FROM usage WHERE kind = 'generation'").get().n;
  assert.equal((await draft("landing", "   ")).status, 400);
  assert.equal((await (await draft("landing", "Provider error")).json()).source, "template");
  assert.equal((await (await draft("blog", "Incomplete")).json()).source, "template");
  assert.equal(count(), 0);
  const landing = await (await draft("landing", "A product launch")).json();
  assert.equal(landing.source, "ai");
  assert.equal(landing.draft.sections[0].heading, "Section");
  const blog = await (await draft("blog", "Writing on product design")).json();
  assert.equal(blog.source, "ai");
  assert.equal(blog.draft.content_markdown, "## Body");
  assert.equal(blog.draft.seo_description, "Writing on product design");
  assert.equal(count(), 2);
  assert.equal(sqlite.prepare("SELECT credits FROM users WHERE id = 'owner'").get().credits, 3);
});

test("without Workers AI, a starter draft is returned and promotion saves social drafts for the live URL", async (t) => {
  const { request, sqlite } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  const fallback = await (await request(route + "/ai-draft", "POST", { kind: "blog", prompt: "An editorial brief" })).json();
  assert.equal(fallback.source, "template");
  assert.equal(fallback.draft.seo_description, "An editorial brief");
  const { page } = await (await request(route, "POST", { ...starterContent("launch"), status: "published" })).json();
  const promotion = route + "/" + page.id + "/promote";
  assert.equal((await request(promotion, "POST", undefined, "other")).status, 404);
  const response = await request(promotion, "POST");
  assert.equal(response.status, 201);
  const { campaign } = await response.json();
  assert.equal(campaign.url, origin + sitePath(page.kind, page.slug));
  assert.deepEqual(campaign.posts.map(({ platform }) => platform), [...defaultPlatformIds]);
  assert.equal(sqlite.prepare("SELECT user_id FROM campaigns WHERE id = ?").get(campaign.id).user_id, "owner");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM usage WHERE kind = 'generation'").get().n, 1);
});

const githubImport = "/api/campaigns/github-import";
const githubRepo = "https://api.github.com/repos/alice/demo";
const repoDetails = { full_name: "Alice/Demo", private: false, default_branch: "main", homepage: "https://demo.example", description: "A demo app.", stargazers_count: 34, language: "TypeScript", topics: ["demo", "workspace"] };

test("GitHub import follows repo transfer redirects only on the GitHub API origin", async (t) => {
  const { request } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  const moved = "https://api.github.com/repositories/123";
  const canonical = "https://api.github.com/repos/newowner/renamed";
  let location = "/repositories/123";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "manual");
    calls.push(url);
    if (url === githubRepo) return new Response(null, { status: 301, headers: { location } });
    if (url === moved) return Response.json({ ...repoDetails, full_name: "NewOwner/Renamed" });
    if (url.startsWith(canonical + "/")) return new Response(null, { status: 404 });
    assert.fail(`Unexpected GitHub URL: ${url}`);
  });
  const result = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(result.status, 201);
  assert.equal((await result.json()).campaign.url, "https://github.com/NewOwner/Renamed");
  assert.deepEqual(calls, [githubRepo, moved, canonical + "/readme", canonical + "/releases?per_page=3", canonical + "/git/trees/main?recursive=1"]);

  calls.length = 0;
  location = "https://example.com/repositories/123";
  assert.equal((await request(githubImport, "POST", { repo: "alice/demo" })).status, 502);
  assert.deepEqual(calls, [githubRepo]);
});

test("GitHub import generates campaign drafts and an editable landing page using repo metadata, releases and screenshots", async (t) => {
  const { request, sqlite } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  const fetched = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Accept, "application/vnd.github+json");
    if (url === githubRepo) return Response.json(repoDetails);
    if (url === githubRepo + "/readme") return Response.json({ path: "docs/README.md", encoding: "base64", content: Buffer.from(
      "# Demo\n\nOrganize incoming work.\n\n![Badge](https://img.shields.io/x)\n![Dashboard](./dashboard.png)\n<img alt=\"Inspector\" src=\"../images/inspector.webp\">\n![Other](http://localhost/private.png)",
    ).toString("base64") });
    if (url === githubRepo + "/releases?per_page=3") return Response.json([
      { tag_name: "v2", name: "Spring release ![Not a screenshot](http://localhost/release.png)", body: "Added a new dashboard." },
      { tag_name: "v3", draft: true, body: "Unpublished notes." },
    ]);
    if (url === githubRepo + "/git/trees/main?recursive=1") return Response.json({ tree: [{ path: "screenshots/more details.png", type: "blob" }, { path: "logo.png", type: "blob" }] });
    assert.fail(`Unexpected GitHub URL: ${url}`);
  });
  assert.equal((await request(githubImport, "POST", { repo: "alice/demo" }, null)).status, 401);
  assert.equal((await request(githubImport, "POST", { repo: "alice/demo" }, "owner", "https://other.example")).status, 403);
  assert.equal(fetched.mock.callCount(), 0);
  const result = await request(githubImport, "POST", { repo: "https://github.com/alice/demo.git/?tab=readme-ov-file" });
  assert.equal(result.status, 201);
  const { campaign, pageId } = await result.json();
  assert.equal(campaign.title, "Demo");
  assert.equal(campaign.url, "https://github.com/Alice/Demo");
  assert.deepEqual(campaign.posts.map(({ platform }) => platform), [...defaultPlatformIds]);
  const saved = sqlite.prepare("SELECT description FROM campaigns WHERE id = ?").get(campaign.id).description;
  assert.match(saved, /TypeScript[\s\S]+34[\s\S]+demo, workspace[\s\S]+demo\.example[\s\S]+Spring release[\s\S]+Organize incoming work/);
  assert.doesNotMatch(saved, /Unpublished notes/);
  assert.equal(sqlite.prepare("SELECT credits FROM users WHERE id = 'owner'").get().credits, 4);
  const pageRequest = route + "/" + pageId;
  assert.equal((await request(pageRequest, "GET", undefined, "other")).status, 404);
  const { page } = await (await request(pageRequest)).json();
  assert.equal(page.status, "draft");
  assert.equal(page.cta_url, campaign.url);
  assert.equal(page.hero_image_url, "https://raw.githubusercontent.com/Alice/Demo/refs/heads/main/docs/dashboard.png");
  const publicPath = sitePath("landing", page.slug);
  assert.equal((await request(publicPath, "GET", undefined, null)).status, 404);
  assert.equal((await request(pageRequest, "PATCH", { status: "published" })).status, 200);
  const html = await (await request(publicPath, "GET", undefined, null)).text();
  assert.match(html, /inspector\.webp/);
  assert.match(html, /screenshots\/more%20details\.png/);
  assert.match(html, /Added a new dashboard/);
  assert.doesNotMatch(html, /img\.shields\.io|localhost\/(?:private|release)\.png|logo\.png/);
});

test("GitHub import handles invalid URLs, unavailable repos and rate limits, and allows repos without optional content", async (t) => {
  const { request } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  let repoStatus = 404;
  const fetched = t.mock.method(globalThis, "fetch", async (url) => {
    if (url !== githubRepo) return new Response(null, { status: 404 });
    if (repoStatus === 200) return Response.json({ ...repoDetails, description: null, homepage: null });
    return new Response(null, { status: repoStatus, headers: { "X-RateLimit-Remaining": "0" } });
  });
  for (const repo of ["https://github.com.evil.example/alice/demo", "https://github.com/alice/demo/issues", "https://github.com/user%2fother/demo", "alice/.."]) {
    assert.equal((await request(githubImport, "POST", { repo })).status, 400);
  }
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal((await request(githubImport, "POST", { repo: "alice/demo" })).status, 404);
  repoStatus = 403;
  const limited = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /GitHub's API rate limit/);
  repoStatus = 200;
  const result = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(result.status, 201);
  const { pageId } = await result.json();
  const { page } = await (await request(route + "/" + pageId)).json();
  assert.equal(page.hero_image_url, "");
  assert.match(page.summary, /Explore Alice\/Demo/);
});

test("GitHub import rolls back the campaign and generation charge when another page fills the allowance", async (t) => {
  const { request, sqlite } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  const create = (title) => request(route, "POST", { kind: "landing", title });
  assert.equal((await create("First")).status, 201);
  assert.equal((await create("Second")).status, 201);
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url !== githubRepo) return new Response(null, { status: 404 });
    assert.equal((await create("Third")).status, 201);
    return Response.json(repoDetails);
  });
  const result = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(result.status, 402);
  assert.match((await result.json()).error, /Your plan allows 3 pages/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM campaigns").get().n, 0);
  assert.equal(sqlite.prepare("SELECT credits FROM users WHERE id = 'owner'").get().credits, 5);
});

test("GitHub import keeps README screenshots when the fallback tree request is rate-limited", async (t) => {
  const { request } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  const tree = githubRepo + "/git/trees/main?recursive=1";
  const fetched = t.mock.method(globalThis, "fetch", async (url) => {
    if (url === githubRepo) return Response.json(repoDetails);
    if (url === githubRepo + "/readme") return Response.json({ path: "README.md", encoding: "base64", content: btoa("![Demo](./demo.png)") });
    if (url === githubRepo + "/releases?per_page=3") return Response.json([]);
    if (url === tree) return new Response(null, { status: 403, headers: { "X-RateLimit-Remaining": "0" } });
    assert.fail(`Unexpected GitHub URL: ${url}`);
  });
  const result = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(result.status, 201);
  assert.ok(fetched.mock.calls.some(({ arguments: [url] }) => url === tree));
  const { pageId } = await result.json();
  const { page } = await (await request(route + "/" + pageId)).json();
  assert.equal(page.hero_image_url, "https://raw.githubusercontent.com/Alice/Demo/refs/heads/main/demo.png");
});

test("GitHub import normalizes raw and blob README screenshot links", async (t) => {
  const { request } = await setup(t, { LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === githubRepo) return Response.json(repoDetails);
    if (url === githubRepo + "/readme") return Response.json({ path: "README.md", encoding: "base64", content: btoa(
      "![Raw](https://github.com/Alice/Demo/raw/refs/heads/main/screenshot.png)\n![Blob](https://github.com/Alice/Demo/blob/main/another.png?raw=true)",
    ) });
    return new Response(null, { status: 404 });
  });
  const result = await request(githubImport, "POST", { repo: "alice/demo" });
  assert.equal(result.status, 201);
  const { pageId } = await result.json();
  const { page } = await (await request(route + "/" + pageId)).json();
  assert.equal(page.hero_image_url, "https://raw.githubusercontent.com/Alice/Demo/refs/heads/main/screenshot.png");
  assert.equal(page.sections.find(({ heading }) => heading === "Screenshots").body, "![Project screenshot](https://raw.githubusercontent.com/Alice/Demo/main/another.png)");
});

test("Free and Starter share a three-item cap across draft, published, landing and blog content", async (t) => {
  const { request, sqlite } = await setup(t);
  sqlite.exec("UPDATE users SET plan = 'starter' WHERE id = 'other'");
  const usage = async (identity = "owner") => (await (await request(route, "GET", undefined, identity)).json()).usage;
  const create = (title, kind = "landing", status = "draft", identity = "owner") => request(route, "POST", { title, kind, status }, identity);
  const one = (await (await create("One")).json()).page;
  assert.equal((await create("Two", "blog", "published")).status, 201);
  const last = await Promise.all([create("Three-A"), create("Three-B")]);
  assert.deepEqual(last.map((response) => response.status).sort(), [201, 402]);
  assert.match((await last.find((response) => response.status === 402).json()).error, /allows 3.*Upgrade/);
  assert.deepEqual(await usage(), { count: 3, limit: 3, plan: "beta" });
  assert.deepEqual(await usage("other"), { count: 0, limit: 3, plan: "starter" });
  assert.equal((await create("Starter one", "blog", "draft", "other")).status, 201);
  assert.equal((await request(route + "/" + one.id, "PATCH", { status: "published" })).status, 200);
  assert.equal((await request(route + "/" + one.id, "DELETE")).status, 204);
  assert.equal((await create("New after deletion")).status, 201);
});

test("effective Pro has 25 slots; Growth and provisioned administrators are unlimited", async (t) => {
  const { request, sqlite } = await setup(t, { ADMIN_EMAILS: "other@example.com" });
  sqlite.exec("UPDATE users SET plan_override = 'pro' WHERE id = 'owner'");
  const usage = async (identity = "owner") => (await (await request(route, "GET", undefined, identity)).json()).usage;
  const create = (title, identity = "owner") => request(route, "POST", { title, kind: "blog" }, identity);
  for (let i = 1; i <= 25; i++) assert.equal((await create("Pro " + i)).status, 201);
  assert.deepEqual(await usage(), { count: 25, limit: 25, plan: "pro" });
  assert.equal((await create("Pro 26")).status, 402);
  sqlite.exec("UPDATE users SET plan_override = 'growth' WHERE id = 'owner'");
  assert.equal((await create("Growth 26")).status, 201);
  assert.deepEqual(await usage(), { count: 26, limit: null, plan: "growth" });
  assert.equal((await usage("other")).limit, 3);
  sqlite.exec("UPDATE users SET admin_provisioned = 1 WHERE id = 'other'");
  for (let i = 1; i <= 26; i++) assert.equal((await create("Admin " + i, "other")).status, 201);
  assert.deepEqual(await usage("other"), { count: 26, limit: null, plan: "admin" });
});
