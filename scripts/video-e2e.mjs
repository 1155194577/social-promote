import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";
import { copyLimit, titleLimit } from "../shared/video.ts";

async function assertSceneTextFits(heading) {
  const bounds = await heading.evaluate((element) => {
    const clip = element.closest(".clip").getBoundingClientRect();
    const copy = element.parentElement.querySelector(".copy").getBoundingClientRect();
    const progress = document.querySelector(".progress").getBoundingClientRect();
    return { top: element.getBoundingClientRect().top - clip.top, bottom: progress.top - copy.bottom };
  });
  assert.ok(bounds.top >= 0 && bounds.bottom >= 0, `Scene text is clipped or overlaps the progress bar: ${JSON.stringify(bounds)}`);
}

const baseURL = new URL(process.env.BASE_URL || "http://localhost:8787").origin;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ baseURL });
  const request = page.request;
  const headers = { Origin: baseURL };
  const generate = (data) => request.post("/api/videos", { headers, data });
  const profile = async () => (await (await request.get("/api/auth/me")).json()).user;

  assert.equal((await generate({ preset: "9:16", pitch: "A short promo" })).status(), 401);
  const signup = await request.post("/api/auth/signup", { headers, data: {
    email: `video-e2e-${randomUUID()}@example.com`, password: randomUUID(),
  } });
  assert.equal(signup.status(), 201);
  const before = await profile();
  assert.ok(before.credits >= 3, "Video E2E needs at least three starter credits.");
  assert.equal((await generate({ preset: "4:3", pitch: "A short promo" })).status(), 400);
  assert.equal((await generate({ preset: "1:1" })).status(), 400);
  assert.equal((await generate({ preset: "1:1", url: `https://example.com/?q=${"x".repeat(180)}` })).status(), 400);
  assert.equal((await profile()).credits, before.credits);

  await page.goto("/");
  await page.getByRole("link", { name: "Video Studio" }).click();
  await page.getByRole("heading", { name: "Video Studio", exact: true }).waitFor();
  const destination = `example.com/${"新商品".repeat(20)}?item=42&variant=blue#details`;
  const productUrl = new URL(`https://${destination}`).href;
  assert.ok(productUrl.length > copyLimit && destination.length < copyLimit);
  await page.getByLabel("Product URL").fill(productUrl);
  await page.getByLabel("Product name (optional)").fill("Northstar Notes");
  await page.getByLabel("Product pitch").fill("Organize team decisions in one place.");
  await page.getByRole("combobox", { name: "Aspect ratio" }).click();
  await page.getByRole("option", { name: /16:9/ }).click();
  const generation = page.waitForResponse((response) => response.url().endsWith("/api/videos") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Generate video" }).click();
  assert.equal((await generation).status(), 201);

  const preview = page.frameLocator('iframe[title="HyperFrames preview"]');
  await preview.getByRole("heading", { name: "Northstar Notes" }).waitFor();
  assert.equal(await preview.locator("#promo").getAttribute("data-width"), "1920");
  assert.equal(await preview.locator("#promo").getAttribute("data-height"), "1080");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Preview position" });
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="Preview position"]').value) >= 2);
  const playback = await slider.evaluate((input) => {
    const root = input.closest(".MuiSlider-root");
    const rail = root.querySelector(".MuiSlider-rail").getBoundingClientRect();
    const thumb = root.querySelector(".MuiSlider-thumb").getBoundingClientRect();
    const track = root.querySelector(".MuiSlider-track").getBoundingClientRect();
    return { position: input.valueAsNumber / Number(input.max), thumb: (thumb.x + thumb.width / 2 - rail.x) / rail.width, track: track.width / rail.width };
  });
  assert.ok(playback.position < 1, "Inspect the slider before playback ends.");
  for (const part of ["thumb", "track"]) {
    assert.ok(Math.abs(playback[part] - playback.position) < 0.03, `Slider ${part} does not follow playback: ${JSON.stringify(playback)}`);
  }
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await slider.press("End");
  const cta = preview.getByRole("link", { name: destination, exact: true });
  await cta.waitFor({ timeout: 5000 });
  assert.equal(await cta.getAttribute("href"), productUrl);
  await page.getByRole("button", { name: "Call to action", exact: true }).click();
  const editedDestination = "shop.example.com/商品?item=7#details";
  const editedUrl = new URL(`https://${editedDestination}`).href;
  await page.getByLabel("Scene copy").fill(editedDestination);
  const editedCta = preview.getByRole("link", { name: editedDestination, exact: true });
  assert.equal(await editedCta.getAttribute("href"), editedUrl);
  await page.getByLabel("Scene copy").fill("Shop the new collection");
  await preview.getByText("Shop the new collection", { exact: true }).waitFor();
  assert.equal(await preview.locator("#scene-3 a").count(), 0);
  for (const copy of ["Shop.", "Visit example.com.invalid.", "https://example.invalid/path"]) {
    await page.getByLabel("Scene copy").fill(copy);
    await preview.getByText(copy, { exact: true }).waitFor();
    assert.equal(await preview.locator("#scene-3 a").count(), 0, `Unexpected CTA link for ${copy}`);
  }
  await page.getByLabel("Scene copy").fill("Visit example.com.");
  assert.equal(await preview.getByRole("link", { name: "example.com", exact: true }).getAttribute("href"), "https://example.com/");
  assert.equal(await preview.locator("#scene-3 .copy").textContent(), "Visit example.com.");
  const fullUrl = "https://shop.example.com/new?item=7#details";
  await page.getByLabel("Scene copy").fill(fullUrl);
  assert.equal(await preview.getByRole("link", { name: fullUrl, exact: true }).getAttribute("href"), fullUrl);
  await page.getByLabel("Scene copy").fill(editedDestination);
  await editedCta.waitFor();
  await page.getByRole("button", { name: "Pitch", exact: true }).click();
  await preview.getByText("Organize team decisions in one place.").waitFor();
  const edited = "From <ideas> & action to decisions";
  await page.getByLabel("Scene title").fill(edited);
  await preview.getByRole("heading", { name: edited }).waitFor();
  await page.getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name: "Evergreen" }).click();
  await preview.getByRole("heading", { name: edited }).waitFor();
  assert.match(await preview.locator("#promo").evaluate((element) => getComputedStyle(element).backgroundColor), /rgb\(7, 30, 26\)/);
  if (process.env.VIDEO_E2E_SCREENSHOT) await page.screenshot({ path: process.env.VIDEO_E2E_SCREENSHOT, fullPage: true });

  await page.getByRole("button", { name: "Call to action", exact: true }).click();
  const exportedCtaCopy = `Visit ${editedDestination}.`;
  await page.getByLabel("Scene copy").fill(exportedCtaCopy);
  await editedCta.waitFor();

  const longTitle = "新機能のご紹介".repeat(titleLimit).slice(0, titleLimit);
  const longCopy = "チームの意思決定をひとつの場所にまとめます。".repeat(copyLimit).slice(0, copyLimit);
  await page.getByRole("button", { name: "Intro", exact: true }).click();
  await page.getByLabel("Scene title").fill(longTitle);
  await page.getByLabel("Scene copy").fill(longCopy);
  await preview.getByText(longCopy, { exact: true }).waitFor();
  await assertSceneTextFits(preview.getByRole("heading", { name: longTitle }));

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download HyperFrames project" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "hyperframes-promo.zip");
  if (process.env.VIDEO_E2E_BUNDLE) await download.saveAs(process.env.VIDEO_E2E_BUNDLE);
  const files = unzipSync(new Uint8Array(await readFile(await download.path())));
  assert.deepEqual(Object.keys(files), ["index.html", "hyperframes.json", "README.txt"]);
  const source = strFromU8(files["index.html"]);
  assert.match(source, /data-composition-id="promo" data-start="0" data-duration="12" data-width="1920" data-height="1080"/);
  assert.match(source, /From &lt;ideas&gt; &amp; action to decisions/);
  assert.match(source, /#071e1a/);
  assert.match(strFromU8(files["README.txt"]), /npx hyperframes render --output promo\.mp4/);
  const exported = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await exported.setContent(source);
  const exportedCta = exported.locator("#scene-3 a");
  assert.equal(await exportedCta.textContent(), editedDestination);
  assert.equal(await exportedCta.getAttribute("href"), editedUrl);
  assert.equal(await exported.locator("#scene-3 .copy").textContent(), exportedCtaCopy);
  await exported.getByText(longCopy, { exact: true }).waitFor();
  await assertSceneTextFits(exported.getByRole("heading", { name: longTitle }));
  await exported.close();
  console.log("✓ Full-length Japanese scene title and copy fit in the preview and downloaded composition");
  console.log("✓ Localized CTA displays the decoded URL, and preview and export link to the full encoded target after editing");
  console.log("✓ CTA edits distinguish sentence punctuation from valid bare and full HTTPS links");
  const after = await profile();
  assert.equal(after.credits, before.credits - 1);
  assert.equal(after.usage.generation.used, before.usage.generation.used + 1);
  assert.equal(after.usage.publishing.used, before.usage.publishing.used);
  await page.getByText(`${after.credits} beta credits`, { exact: true }).waitFor();
  console.log("✓ Video Studio generates a landscape promo; playback, scrubbing, scene and theme edits and project export use exactly one generation and one beta credit");

  for (const [preset, input] of [["9:16", { url: "https://example.com/item" }], ["1:1", { pitch: "Product pitch without a website" }]]) {
    const response = await generate({ preset, ...input });
    assert.equal(response.status(), 201);
    const { project } = await response.json();
    assert.equal(project.preset, preset);
    assert.equal(project.scenes.length, 3);
    if (input.url) assert.equal(project.scenes[2].copy, "example.com/item");
    else assert.equal(project.scenes[1].copy, input.pitch);
  }
  const final = await profile();
  assert.equal(final.credits, before.credits - 3);
  assert.equal(final.usage.generation.used, before.usage.generation.used + 3);
  console.log(`✓ URL-only portrait and pitch-only square generation, invalid requests, and sign-in enforcement on ${baseURL}`);
} finally {
  await browser.close();
}
