import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { unstable_splitSqlQuery } from "wrangler";
import { assetSizeError, canPreviewAsset, describeAsset, maxAssetBytes } from "../shared/assets.ts";

const migrations = new URL("../migrations/", import.meta.url);
const assetMigration = "0012_assets_library.sql";
const readMigration = (name) => readFileSync(new URL(name, migrations), "utf8");
const migrationNames = readdirSync(migrations).sort();
const scripts = migrationNames.map(readMigration);
const seed = `
  INSERT INTO users (id,email,password,credits) VALUES ('owner','owner@example.com','hash',10), ('other','other@example.com','hash',0);
  INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('own','owner','Product','https://example.com',''), ('foreign','other','Other','https://example.com','');
  INSERT INTO posts (id,campaign_id,platform,hook,body,hashtags,code) VALUES
    ('post','own','threads','Hook','Body','[]','code'),
    ('x','own','x','Hook','Body','[]','code-x'),
    ('linkedin','own','linkedin','Hook','Body','[]','code-linkedin');
`;

test("classifies common uploads and only previews safe image and video types", () => {
  for (const [category, names] of Object.entries({ video: ["mp4", "webm", "mov"], model3d: ["glb", "gltf", "stl", "usdz", "obj", "fbx"], image: ["png", "jpg", "jpeg", "webp", "gif"] })) {
    for (const ext of names) assert.equal(describeAsset(`File.${ext.toUpperCase()}`, "").category, category);
  }
  assert.deepEqual(describeAsset("untitled", "video/mp4"), { category: "video", mimeType: "video/mp4", fileExt: "" });
  assert.deepEqual(describeAsset("README", ""), { category: "other", mimeType: "application/octet-stream", fileExt: "" });
  assert.equal(canPreviewAsset(describeAsset("script.svg", "image/svg+xml").mimeType), false);
  assert.equal(canPreviewAsset(describeAsset("danger.mp4", "text/html").mimeType), true);
  assert.match(assetSizeError(0), /non-empty/);
  assert.equal(assetSizeError(maxAssetBytes), "");
  assert.match(assetSizeError(maxAssetBytes + 1), /10 MB/);
});

test("asset migration keeps prior posts, enforces references and cleans up uploaded parts", () => {
  const db = new DatabaseSync(":memory:");
  try {
    for (const name of migrationNames.filter((name) => name < assetMigration)) db.exec(readMigration(name));
    db.exec(seed);
    db.exec(readMigration(assetMigration));
    assert.equal(db.prepare("SELECT asset_id FROM posts WHERE id='post'").get().asset_id, null);
    const insert = db.prepare("INSERT INTO assets (id,user_id,campaign_id,name,category,mime_type,size_bytes,share_code) VALUES (?,?,?,'Clip',?,'video/mp4',1,?)");
    assert.throws(() => insert.run("bad", "unknown", null, "video", "new"), /FOREIGN KEY/);
    assert.throws(() => insert.run("bad", "owner", null, "bogus", "new"), /CHECK constraint/);
    insert.run("asset", "owner", "foreign", "video", "shared");
    assert.throws(() => insert.run("bad", "owner", null, "video", "shared"), /UNIQUE constraint/);
    db.exec("INSERT INTO asset_parts VALUES ('asset',0,X'42'); UPDATE posts SET asset_id='asset' WHERE id='post'; DELETE FROM campaigns WHERE id='foreign'");
    assert.equal(db.prepare("SELECT campaign_id FROM assets").get().campaign_id, null);
    db.exec("DELETE FROM assets WHERE id='asset'");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM asset_parts").get().n, 0);
    assert.equal(db.prepare("SELECT asset_id FROM posts WHERE id='post'").get().asset_id, null);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler"));
const { build } = wranglerRequire("esbuild");
const { Miniflare, Response, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const base = "http://localhost:8787";

test("Worker E2E: upload, isolation, ranged download and publishing with attached media", { timeout: 45000 }, async (t) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import worker from "./worker/index.ts";
      import { seal } from "./worker/social.ts";
      export default { async fetch(request, env, ctx) {
        if (new URL(request.url).pathname === "/fixture/connections") {
          for (const platform of ["threads", "x", "linkedin"]) {
            const token = await seal(env, { access: "fixture-access" }, "owner", platform, "account");
            await env.DB.prepare("INSERT INTO connections (user_id, platform, account_id, token, expires_at) VALUES ('owner', ?, 'account', ?, ?)").bind(platform, token, Math.floor(Date.now() / 1000) + 3600).run();
          }
          return new Response(null, { status: 204 });
        }
        if (new URL(request.url).pathname === "/fixture/run") {
          const { runQueue } = await import("./worker/social.ts");
          await runQueue(env);
          return new Response(null, { status: 204 });
        }
        return worker.fetch(request, env, ctx);
      } };
    ` },
    write: false, bundle: true, platform: "browser", format: "esm",
  });
  const clip = Buffer.alloc(256 * 1024 + 16, 9);
  clip.set([1, 2, 3, 4], 256 * 1024 - 2);
  const photo = Buffer.from([10, 20, 30]);
  let clipUrl;
  let linkedInCategory;
  let threadsReady = false;
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    script: bundle.outputFiles[0].text, modules: true, compatibilityDate: "2025-12-01",
    cf: false, d1Databases: { DB: "assets-e2e" }, bindings: {
      SITE_URL: base, SOCIAL_TOKEN_KEY: Buffer.alloc(32).toString("base64url"), X_CLIENT_ID: "fixture", X_CLIENT_SECRET: "fixture",
      LINKEDIN_CLIENT_ID: "fixture", LINKEDIN_CLIENT_SECRET: "fixture", THREADS_CLIENT_ID: "fixture", THREADS_CLIENT_SECRET: "fixture",
    },
    async outboundService(request) {
      const url = new URL(request.url);
      calls.push(url.pathname);
      switch (url.hostname + url.pathname) {
        case "graph.threads.net/v1.0/account/threads": {
          const data = new URLSearchParams(await request.text());
          assert.equal(data.get("media_type"), "VIDEO");
          assert.equal(data.get("video_url"), clipUrl);
          assert.match(data.get("text"), /Hook/);
          return Response.json({ id: "container" });
        }
        case "graph.threads.net/v1.0/container": return Response.json({ status: threadsReady ? "FINISHED" : "IN_PROGRESS" });
        case "graph.threads.net/v1.0/account/threads_publish": return Response.json({ id: "published-threads" });
        case "api.x.com/2/media/upload/initialize": {
          assert.deepEqual(await request.json(), { media_type: "video/mp4", total_bytes: clip.length, media_category: "tweet_video" });
          return Response.json({ data: { id: "media-x" } });
        }
        case "api.x.com/2/media/upload/media-x/append": {
          const data = await request.formData();
          assert.equal(data.get("segment_index"), "0");
          assert.deepEqual(Buffer.from(await data.get("media").arrayBuffer()), clip);
          return new Response(null, { status: 204 });
        }
        case "api.x.com/2/media/upload/media-x/finalize": return Response.json({ data: { processing_info: { state: "in_progress", check_after_secs: 5 } } });
        case "api.x.com/2/media/upload":
          assert.equal(url.searchParams.get("media_id"), "media-x");
          return Response.json({ data: { processing_info: { state: "succeeded" } } });
        case "api.x.com/2/tweets": {
          const tweet = await request.json();
          if (tweet.media) {
            assert.deepEqual(tweet.media, { media_ids: ["media-x"] });
            assert.match(tweet.text, /^Fresh hook\b/);
            assert.match(tweet.text, /\/r\/evergreen\//);
          }
          return Response.json({ data: { id: tweet.media ? "published-x" : "published-text" } });
        }
        case "api.linkedin.com/v2/assets": {
          assert.equal(url.searchParams.get("action"), "registerUpload");
          const registered = (await request.json()).registerUploadRequest;
          assert.deepEqual(registered.recipes, [`urn:li:digitalmediaRecipe:feedshare-${linkedInCategory.toLowerCase()}`]);
          assert.deepEqual(registered.supportedUploadMechanism, [linkedInCategory === "VIDEO" ? "SINGLE_REQUEST_UPLOAD" : "SYNCHRONOUS_UPLOAD"]);
          return Response.json({ value: { asset: "urn:li:digitalmediaAsset:fixture", uploadMechanism: { "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": { uploadUrl: "https://api.linkedin.com/mediaUpload/fixture" } } } });
        }
        case "api.linkedin.com/mediaUpload/fixture":
          assert.equal(request.method, "PUT");
          assert.equal(request.headers.get("authorization"), linkedInCategory === "VIDEO" ? null : "Bearer fixture-access");
          assert.deepEqual(Buffer.from(await request.arrayBuffer()), linkedInCategory === "VIDEO" ? clip : photo);
          return new Response(null, { status: 201 });
        case "api.linkedin.com/v2/assets/fixture":
          assert.equal(linkedInCategory, "VIDEO");
          return Response.json({ recipes: [{ recipe: "urn:li:digitalmediaRecipe:feedshare-video", status: "AVAILABLE" }] });
        case "api.linkedin.com/v2/ugcPosts": {
          const content = (await request.json()).specificContent["com.linkedin.ugc.ShareContent"];
          assert.equal(content.shareMediaCategory, linkedInCategory);
          assert.deepEqual(content.media, [{ status: "READY", media: "urn:li:digitalmediaAsset:fixture" }]);
          return new Response(null, { status: 201, headers: { "x-restli-id": `published-linkedin-${linkedInCategory.toLowerCase()}` } });
        }
        default: throw new Error(`Unexpected request to ${url.href}`);
      }
    },
  }));
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const sql of [...scripts, seed]) await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
  const ownerToken = "a".repeat(43);
  const otherToken = "b".repeat(43);
  const owner = `promote=${ownerToken}`;
  const other = `promote=${otherToken}`;
  for (const [id, token] of [["owner", ownerToken], ["other", otherToken]]) {
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("base64url");
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(hash, id, Math.floor(Date.now() / 1000) + 3600).run();
  }
  async function check(path, status, { cookie, json, body, method = (json !== undefined || body) ? "POST" : "GET", headers } = {}) {
    if (body instanceof FormData) {
      const multipart = new Request(base, { method, body });
      headers = { "Content-Type": multipart.headers.get("content-type"), ...headers };
      body = Buffer.from(await multipart.arrayBuffer());
    }
    const response = await mf.dispatchFetch(base + path, {
      method, body: json === undefined ? body : JSON.stringify(json),
      headers: { Origin: base, ...(cookie && { Cookie: cookie }), ...(json !== undefined && { "Content-Type": "application/json" }), ...headers },
    });
    assert.equal(response.status, status, `${path}: ${response.status === status ? "" : await response.text()}`);
    return response;
  }
  function form(bytes, name, type, campaignId) {
    const body = new FormData();
    body.set("file", new File([bytes], name, { type }));
    if (campaignId) body.set("campaignId", campaignId);
    return body;
  }
  await check("/api/assets", 401);
  assert.deepEqual(await (await check("/api/assets", 200, { cookie: owner })).json(), { assets: [] });
  await check("/api/assets", 400, { cookie: owner, body: new FormData() });
  await check("/api/assets", 400, { cookie: owner, body: form([], "empty.mp4", "video/mp4") });
  await check("/api/assets", 400, { cookie: owner, body: form(new Uint8Array(maxAssetBytes + 1), "huge.mp4", "video/mp4") });
  const { asset: large } = await (await check("/api/assets", 201, { cookie: owner, body: form(new Uint8Array(maxAssetBytes), "large.glb", "") })).json();
  assert.equal(large.size_bytes, maxAssetBytes);
  await check(`/api/assets/${large.id}`, 200, { cookie: owner, method: "DELETE" });
  await check("/api/assets", 404, { cookie: other, body: form(clip, "clip.mp4", "video/mp4", "own") });
  const clipForm = form(clip, "clip.mp4", "video/mp4", "own");
  clipForm.set("name", "Demo clip");
  const { asset } = await (await check("/api/assets", 201, { cookie: owner, body: clipForm })).json();
  clipUrl = asset.url;
  assert.equal(asset.name, "Demo clip");
  assert.equal(asset.size_bytes, clip.length);
  const { asset: image } = await (await check("/api/assets", 201, { cookie: owner, body: form(photo, "photo.png", "image/png") })).json();
  const { asset: html } = await (await check("/api/assets", 201, { cookie: owner, body: form(new Uint8Array([1]), "file.html", "text/html") })).json();
  const htmlResponse = await check(new URL(html.url).pathname, 200);
  assert.equal(htmlResponse.headers.get("content-type"), "application/octet-stream");
  assert.equal(htmlResponse.headers.get("content-security-policy"), "sandbox; default-src 'none'");
  assert.match(htmlResponse.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual([...new Uint8Array(await htmlResponse.arrayBuffer())], [1]);
  assert.deepEqual((await (await check("/api/assets?category=video&campaignId=own", 200, { cookie: owner })).json()).assets, [asset]);
  await check("/api/assets?category=invalid", 400, { cookie: owner });
  assert.deepEqual((await (await check("/api/assets", 200, { cookie: other })).json()).assets, []);
  await check(`/api/assets/${asset.id}/file`, 404, { cookie: other });
  await check(`/api/assets/${asset.id}`, 404, { cookie: other, method: "DELETE" });
  const ownDownload = await check(`/api/assets/${asset.id}/file?download=1`, 200, { cookie: owner });
  assert.match(ownDownload.headers.get("content-disposition"), /^attachment;/);
  assert.deepEqual(Buffer.from(await ownDownload.arrayBuffer()), clip);
  const publicPath = new URL(asset.url).pathname;
  for (const [url, mime, bytes] of [[publicPath, "video/mp4", clip], [new URL(image.url).pathname, "image/png", photo]]) {
    const inline = await check(url, 200);
    assert.equal(inline.headers.get("content-type"), mime);
    assert.equal(inline.headers.get("content-security-policy"), null);
    assert.equal(inline.headers.get("content-disposition"), null);
    assert.equal(inline.headers.get("x-content-type-options"), "nosniff");
    assert.equal(inline.headers.get("cache-control"), "no-store");
    assert.deepEqual(Buffer.from(await inline.arrayBuffer()), bytes);
  }
  const ranged = await check(publicPath, 206, { headers: { Range: "bytes=262142-262145" } });
  assert.equal(ranged.headers.get("content-range"), `bytes 262142-262145/${clip.length}`);
  assert.equal(ranged.headers.get("content-length"), "4");
  assert.equal(ranged.headers.get("x-content-type-options"), "nosniff");
  assert.equal(ranged.headers.get("content-security-policy"), null);
  assert.deepEqual([...new Uint8Array(await ranged.arrayBuffer())], [1, 2, 3, 4]);
  assert.equal((await check(publicPath, 416, { headers: { Range: "bytes=-0" } })).headers.get("content-range"), `bytes */${clip.length}`);
  const patch = (post, assetId, cookie = owner, status = 200) =>
    check(`/api/campaigns/posts/${post}/asset`, status, { method: "PATCH", cookie, json: { assetId } });
  await patch("post", asset.id, other, 404);
  await patch("post", "missing", owner, 404);
  await patch("post", undefined, owner, 400);
  assert.deepEqual((await (await patch("post", asset.id)).json()).post.asset, asset);
  const campaigns = await (await check("/api/campaigns", 200, { cookie: owner })).json();
  assert.deepEqual(campaigns.campaigns[0].posts.find(({ id }) => id === "post").asset, asset);
  assert.equal((await (await patch("post", null)).json()).post.assetId, null);
  await patch("post", asset.id);
  await check("/fixture/connections", 204);
  const scheduledAt = new Date(Date.now() + 120_000).toISOString();
  const queue = (postId, assetId, status = 202) => check("/api/social/queue", status, { cookie: owner, json: { postId, assetId, scheduledAt } });
  await check("/api/social/queue", 404, { cookie: owner, json: { postId: "post", assetId: "missing", scheduledAt } });
  const { asset: webm } = await (await check("/api/assets", 201, { cookie: owner, body: form(clip, "clip.webm", "video/webm") })).json();
  const { asset: webp } = await (await check("/api/assets", 201, { cookie: owner, body: form(photo, "photo.webp", "image/webp") })).json();
  const { asset: oversizedImage } = await (await check("/api/assets", 201, {
    cookie: owner, body: form(new Uint8Array(5 * 1024 * 1024 + 1), "large.png", "image/png"),
  })).json();
  await patch("post", webm.id);
  assert.match((await (await queue("post", undefined, 400)).json()).error, /video\/webm.*Threads/);
  assert.match((await (await queue("linkedin", webp.id, 400)).json()).error, /image\/webp.*LinkedIn/);
  assert.match((await (await queue("x", oversizedImage.id, 400)).json()).error, /X images must be 5 MB or smaller/);
  assert.match((await (await queue("x", html.id, 400)).json()).error, /text\/html.*X/);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id = 'owner' AND kind = 'publishing'").first()).n, 0);
  assert.equal((await db.prepare("SELECT credits FROM users WHERE id = 'owner'").first()).credits, 10);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM queue").first()).n, 0);
  await patch("post", asset.id);
  await queue("post");
  await queue("x", asset.id);
  await db.prepare("UPDATE queue SET repost_hook = 'Fresh hook' WHERE post_id = 'x'").run();
  await queue("linkedin", image.id);
  linkedInCategory = "IMAGE";
  await db.prepare("UPDATE queue SET scheduled_at=0").run();
  await check("/fixture/run", 204);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM queue WHERE status = 'queued' AND media_poll_after > ?").bind(Math.floor(Date.now() / 1000)).first()).n, 2);
  const initialCalls = calls.length;
  await check("/fixture/run", 204);
  assert.equal(calls.length, initialCalls);
  threadsReady = true;
  await db.prepare("UPDATE queue SET media_poll_after=0").run();
  await check("/fixture/run", 204);
  assert.deepEqual((await db.prepare("SELECT external_id FROM queue ORDER BY external_id").all()).results.map((row) => row.external_id),
    ["published-linkedin-image", "published-threads", "published-x"], JSON.stringify((await db.prepare("SELECT status,error FROM queue").all()).results));
  await queue("x", null);
  await queue("linkedin", asset.id);
  linkedInCategory = "VIDEO";
  await db.prepare("UPDATE queue SET scheduled_at=0").run();
  await check("/fixture/run", 204);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM queue WHERE external_id = 'published-text'").first()).n, 1);
  await db.prepare("UPDATE queue SET media_poll_after=0").run();
  await check("/fixture/run", 204);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM queue WHERE external_id = 'published-linkedin-video'").first()).n, 1);
  assert.equal(calls.filter((path) => path === "/2/media/upload/initialize").length, 1);
  assert.equal(calls.filter((path) => path === "/v1.0/account/threads").length, 1);
  await check(`/api/assets/${asset.id}`, 200, { cookie: owner, method: "DELETE" });
  await check(publicPath, 404);
  assert.equal((await db.prepare("SELECT asset_id FROM posts WHERE id='post'").first()).asset_id, null);
  const { asset: largeGif } = await (await check("/api/assets", 201, {
    cookie: owner, body: form(new Uint8Array(5 * 1024 * 1024 + 1), "large.gif", "image/gif"),
  })).json();
  const queuedGif = await (await queue("x", largeGif.id)).json();
  assert.equal(queuedGif.status, "queued");
});
