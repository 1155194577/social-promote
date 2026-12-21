import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { aspectRatios, assetKinds, lightingNames } from "../shared/studio.ts";
import { kelvinToRgb, lighting, lightNames, samples } from "../app/studio-presets.ts";
import { liftTextureShadows, textureShadowLift } from "../app/studio-delight.ts";
import { studio } from "../worker/studio.ts";

test("temperature ranges from warm amber to cool blue", () => {
  assert.deepEqual(kelvinToRgb(1000), [255, 68, 0]);
  assert.deepEqual(kelvinToRgb(400), kelvinToRgb(1000));
  const neutral = kelvinToRgb(6500);
  assert.ok(neutral.every((channel) => channel > 245));
  const cool = kelvinToRgb(12000);
  assert.ok(cool[0] < cool[2]);
  assert.equal(cool[2], 255);
});

test("the studio provides five animated rigs, four samples and three exact export ratios", () => {
  assert.deepEqual(Object.keys(lighting), Object.keys(lightingNames));
  assert.equal(Object.keys(lighting).length, 5);
  for (const { rig, motion } of Object.values(lighting)) {
    assert.deepEqual(Object.keys(rig), lightNames);
    assert.ok(lightNames.includes(motion[0]) && motion.slice(1).every((number) => number > 0));
    for (const light of Object.values(rig)) {
      assert.match(light.tint, /^#[0-9a-f]{6}$/);
      assert.ok(light.intensity > 0 && light.kelvin >= 2000 && light.kelvin <= 12000);
    }
  }
  assert.deepEqual(Object.keys(samples), ["aeropod", "chrono-dial", "prism-lens", "coca-cola"]);
  assert.equal(samples["coca-cola"], "Coca-Cola");
  assert.deepEqual(Object.keys(aspectRatios), ["9:16", "16:9", "1:1"]);
  for (const [ratio, [width, height]] of Object.entries(aspectRatios)) {
    const [x, y] = ratio.split(":").map(Number);
    assert.equal(width * y, height * x);
  }
});

test("shadow smoothing includes zero-lift neighbors rather than pulling lift into bright areas", () => {
  const pixels = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) {
    const x = i % 64, tone = x >= 20 && x < 32 ? 60 : 180;
    pixels.set([tone, tone, tone, 255], 4 * i);
  }
  const lift = textureShadowLift(pixels);
  assert.ok(lift[32 * 64 + 26] > .5, "The shadow interior should receive visible lift");
  assert.ok(lift[32 * 64 + 36] < .025, "Nearby lit pixels should stay nearly unchanged");
});

test("a large texture without shadow lift does not allocate a resized replacement", (t) => {
  const source = { width: 4096, height: 4096 };
  const drawImage = t.mock.fn();
  const createElement = t.mock.fn(() => ({
    getContext: () => ({
      drawImage,
      getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(255) }),
    }),
  }));
  Object.defineProperty(globalThis, "document", { value: { createElement }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "document"));
  assert.equal(liftTextureShadows(source, .75), undefined);
  assert.equal(createElement.mock.callCount(), 1);
  assert.deepEqual(drawImage.mock.calls[0].arguments, [source, 0, 0, 64, 64]);
});

test("studio delight validates the preview and meters AI before each assessment", async () => {
  let calls = 0, charges = 0, answer = "2", exhausted = false;
  const env = {
    SITE_URL: "https://studio.example",
    DB: { prepare: (sql) => ({ bind: () => ({
      all: async () => ({ results: [] }),
      run: async () => {
        assert.match(sql, /INSERT INTO usage/);
        if (exhausted) throw new Error("quota_exhausted");
        charges++;
      },
    }) }) },
    AI: { run: async (model, input) => {
      calls++;
      assert.equal(charges, calls);
      assert.equal(model, "@cf/moondream/moondream3.1-9B-A2B");
      assert.equal(input.task, "query");
      assert.equal(input.image, "data:image/jpeg;base64,/9j/4A==");
      return { answer };
    } },
  };
  // Isolate the studio handler from session authentication.
  const { Hono } = await import("hono");
  const { HttpError } = await import("../worker/core.ts");
  const app = new Hono();
  app.use("*", async (c, next) => { c.set("user", { id: "u", plan: "beta", credits: 10 }); await next(); });
  app.onError((error, c) => {
    if (!(error instanceof HttpError)) throw error;
    return c.json({ error: error.message }, error.status);
  });
  app.route("/", studio);
  const request = (image) => app.request("/delight", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image }),
  }, env);
  assert.equal((await request("https://example.com/photo.jpg")).status, 400);
  assert.deepEqual(await (await request("data:image/jpeg;base64,/9j/4A==")).json(), { strength: .7, ai: true, charged: true });
  answer = "9";
  assert.deepEqual(await (await request("data:image/jpeg;base64,/9j/4A==")).json(), { strength: .55, ai: false, charged: true });
  exhausted = true;
  assert.equal((await request("data:image/jpeg;base64,/9j/4A==")).status, 429);
  assert.equal(calls, 2);
  assert.equal(charges, 2);
});

test("studio migration preserves ownership, rejects invalid values and cleans up video parts", () => {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(directory).sort()) db.exec(readFileSync(new URL(name, directory), "utf8"));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM studio_assets").get().count, 0);
  db.exec("INSERT INTO users (id,email,password,credits) VALUES ('u','u@example.com','hash',1); INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('c','u','Title','https://example.com','');");
  const insert = db.prepare(`INSERT INTO studio_assets (id,user_id,campaign_id,title,asset_kind,aspect_ratio,lighting_preset,mime_type,share_code)
    VALUES (?,?,?,?,?,?,'apple-softbox','video/webm',?)`);
  assert.throws(() => insert.run("bad", "u", "c", "Product", "sample", "3:2", "code"), /CHECK constraint/);
  assert.throws(() => insert.run("bad", "u", "c", "Product", "other", "1:1", "code"), /CHECK constraint/);
  assert.throws(() => insert.run("bad", "missing", null, "Product", "sample", "16:9", "code"), /FOREIGN KEY/);
  insert.run("asset", "u", "c", "Product", "sample", "9:16", "code");
  assert.throws(() => insert.run("duplicate", "u", "c", "Product", "sample", "9:16", "code"), /UNIQUE constraint/);
  db.exec("INSERT INTO studio_video_parts VALUES ('asset',0,X'1a45dfa3'); DELETE FROM campaigns WHERE id='c';");
  const saved = db.prepare("SELECT campaign_id, cta, duration_ms FROM studio_assets").get();
  assert.deepEqual({ ...saved }, { campaign_id: null, cta: "", duration_ms: 0 });
  db.exec("DELETE FROM studio_assets WHERE id='asset';");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM studio_video_parts").get().count, 0);
  db.close();
});

test("USDZ upgrade preserves existing share codes, ordering and complete video parts", () => {
  const db = new DatabaseSync(":memory:");
  const directory = new URL("../migrations/", import.meta.url);
  const upgrade = "0009_studio_usdz.sql";
  for (const name of readdirSync(directory).sort().filter((name) => name < upgrade)) {
    db.exec(readFileSync(new URL(name, directory), "utf8"));
  }
  db.exec(`
    INSERT INTO users (id,email,password,credits) VALUES ('u','u@example.com','hash',1);
    INSERT INTO campaigns (id,user_id,title,url,description) VALUES ('c','u','Title','https://example.com','');
    INSERT INTO studio_assets (rowid,id,user_id,campaign_id,title,asset_kind,aspect_ratio,lighting_preset,mime_type,share_code)
    VALUES (8,'old','u','c','Previous','glb','1:1','apple-softbox','video/webm','existing-share');
    INSERT INTO studio_video_parts VALUES ('old',0,X'1a45dfa3'), ('old',1,X'010203');
  `);
  db.exec(readFileSync(new URL(upgrade, directory), "utf8"));
  const existing = db.prepare("SELECT rowid, campaign_id, share_code FROM studio_assets WHERE id = 'old'").get();
  assert.deepEqual({ ...existing }, { rowid: 8, campaign_id: "c", share_code: "existing-share" });
  assert.deepEqual(db.prepare("SELECT hex(bytes) AS bytes FROM studio_video_parts ORDER BY part").all().map(({ bytes }) => bytes), ["1A45DFA3", "010203"]);
  assert.ok(assetKinds.includes("usdz"));
  const insert = db.prepare(`INSERT INTO studio_assets (id,user_id,title,asset_kind,aspect_ratio,lighting_preset,mime_type,share_code)
    VALUES (?,'u','Asset',?,'16:9','apple-softbox','video/webm',?)`);
  for (const kind of assetKinds) insert.run(kind, kind, `share-${kind}`);
  assert.throws(() => insert.run("usd", "usd", "standalone-usd"), /CHECK constraint/);
  db.exec("DELETE FROM studio_assets WHERE id = 'old';");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM studio_video_parts").get().count, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
});
