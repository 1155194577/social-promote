import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "playwright";
import { copyLimit, titleLimit, videoUrlLimit } from "../shared/video.ts";

async function assertSceneTextFits(heading) {
  const bounds = await heading.evaluate((element) => {
    const clip = element.closest(".clip").getBoundingClientRect();
    const copy = element.parentElement.querySelector(".copy:last-child").getBoundingClientRect();
    const progress = document.querySelector(".progress").getBoundingClientRect();
    return { top: element.getBoundingClientRect().top - clip.top, bottom: progress.top - copy.bottom };
  });
  assert.ok(bounds.top >= 0 && bounds.bottom >= 0, `Scene text is clipped or overlaps the progress bar: ${JSON.stringify(bounds)}`);
}

async function assertVideoPlays(page, label) {
  const video = page.locator(`video[aria-label="${label}"]`);
  await video.evaluate(async (element) => {
    element.muted = true;
    await element.play();
  });
  await page.waitForFunction((label) => {
    const element = document.querySelector(`video[aria-label="${label}"]`);
    return element?.videoWidth > 0 && element.currentTime > 0.25;
  }, label);
  await video.evaluate((element) => element.pause());
}

async function checkRecording(page) {
  const studio = page.getByRole("link", { name: "Video Studio" });
  const open = page.getByRole("button", { name: "Record Video", exact: true });
  const dialog = page.getByRole("dialog", { name: "Record Video" });
  const start = dialog.getByRole("button", { name: "Start recording" });
  const close = dialog.getByRole("button", { name: "Close" });

  await open.click();
  await start.click();
  const live = dialog.getByLabel("Live recording preview");
  await page.waitForFunction(() => document.querySelector('[aria-label="Live recording preview"]')?.currentTime > 0.6);
  const tracks = await live.evaluateHandle((video) => video.srcObject.getTracks());
  assert.deepEqual(await tracks.evaluate((tracks) => tracks.map((track) => track.kind).sort()), ["audio", "video"]);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  assert.ok(await live.isVisible());
  await dialog.getByRole("button", { name: "Stop recording" }).click();
  await page.waitForFunction(() => {
    const video = document.querySelector('[aria-label="Recorded video preview"]');
    return video?.duration > 0 && Number.isFinite(video.duration) && !video.seeking && video.currentTime === 0;
  });
  const seek = await dialog.getByLabel("Recorded video preview").evaluate(async (video) => {
    const midpoint = video.duration / 2;
    const seeked = new Promise((resolve) => video.addEventListener("seeked", resolve, { once: true }));
    video.currentTime = midpoint;
    await seeked;
    const actual = video.currentTime;
    video.currentTime = 0;
    return { midpoint, actual };
  });
  assert.ok(Math.abs(seek.actual - seek.midpoint) < 0.05, JSON.stringify(seek));
  await assertVideoPlays(page, "Recorded video preview");
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  assert.ok(await dialog.getByLabel("Recorded video preview").isVisible());
  const discard = page.waitForEvent("dialog");
  const closing = close.click();
  const confirm = await discard;
  assert.equal(confirm.message(), "Discard this recording?");
  await confirm.dismiss();
  await closing;
  assert.ok(await dialog.getByLabel("Recorded video preview").isVisible());
  assert.ok(await tracks.evaluate((tracks) => tracks.every((track) => track.readyState === "ended")));
  await tracks.dispose();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("link", { name: "Download video" }).click(),
  ]);
  const filename = download.suggestedFilename();
  assert.match(filename, /^camera-recording-.*\.(webm|mp4)$/);
  assert.ok((await readFile(await download.path())).length);
  const upload = page.waitForResponse((response) => response.url().endsWith("/api/assets") && response.request().method() === "POST");
  await dialog.getByRole("button", { name: "Save to Asset Library" }).click();
  assert.equal((await upload).status(), 201);
  await dialog.getByText("Video saved to your Asset Library.").waitFor();
  if (process.env.VIDEO_RECORDER_SCREENSHOT) await dialog.screenshot({ path: process.env.VIDEO_RECORDER_SCREENSHOT });
  await close.click();
  await page.getByRole("link", { name: "Asset Library" }).click();
  await page.getByRole("heading", { name: "Asset Library" }).waitFor();
  await assertVideoPlays(page, filename);
  await studio.click();
  console.log("✓ Camera and microphone capture, playback and scrubbing, dismissal protection, download, and Asset Library upload and playback");

  // Headless Chrome has no screen picker; use a canvas stream to exercise real recording after selection.
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException("Canceled", "NotAllowedError"); };
  });
  await open.click();
  await dialog.getByRole("combobox", { name: "Video source" }).click();
  await page.getByRole("option", { name: "Screen", exact: true }).click();
  await start.click();
  await dialog.getByText(/Screen sharing was canceled or blocked/).waitFor();
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async ({ video }) => {
      if (!video) throw new Error("Screen capture requires video.");
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      const stream = canvas.captureStream(15);
      function draw() {
        if (stream.getVideoTracks()[0].readyState === "ended") return;
        context.fillStyle = `hsl(${performance.now() % 360} 75% 40%)`;
        context.fillRect(0, 0, canvas.width, canvas.height);
        requestAnimationFrame(draw);
      }
      draw();
      return stream;
    };
  });
  await dialog.getByRole("checkbox", { name: "Include microphone audio" }).uncheck();
  await start.click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Live recording preview"]')?.currentTime > 0.6);
  await live.evaluate((video) => {
    const [track] = video.srcObject.getVideoTracks();
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });
  await assertVideoPlays(page, "Recorded video preview");
  page.once("dialog", (confirm) => confirm.accept());
  await close.click();
  await dialog.waitFor({ state: "detached" });
  console.log("✓ Screen capture handles picker cancellation and produces playable video when sharing ends");
}

const baseURL = new URL(process.env.BASE_URL || "http://localhost:8787").origin;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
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
  assert.equal((await request.put("/api/auth/me/tutorial", { headers })).status(), 200);
  const before = await profile();
  assert.ok(before.credits >= 3, "Video E2E needs at least three starter credits.");
  assert.equal((await generate({ preset: "4:3", pitch: "A short promo" })).status(), 400);
  assert.equal((await generate({ preset: "1:1" })).status(), 400);
  assert.equal((await generate({ preset: "1:1", url: `https://example.com/?q=${"x".repeat(180)}` })).status(), 400);
  assert.equal((await profile()).credits, before.credits);

  await page.goto("/");
  await page.getByRole("link", { name: "Video Studio" }).click();
  await page.getByRole("heading", { name: "Video Studio", exact: true }).waitFor();
  await checkRecording(page);
  const destination = `example.com/${"新商品".repeat(20)} featured?item=42&variant=blue#details`;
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
  const cta = preview.locator("#scene-3 a");
  const generatedCopy = preview.locator("#scene-3 .copy").first();
  await generatedCopy.waitFor({ timeout: 5000 });
  assert.equal(await generatedCopy.textContent(), destination);
  assert.equal(await cta.getAttribute("href"), productUrl);
  await page.getByRole("button", { name: "Call to action", exact: true }).click();
  const linkField = page.getByRole("textbox", { name: "Link", exact: true });
  const downloadButton = page.getByRole("button", { name: "Download HyperFrames project" });
  assert.equal(await linkField.inputValue(), productUrl);
  await page.getByLabel("Scene copy").fill(`Visit ${destination}`);
  await preview.getByText(`Visit ${destination}`, { exact: true }).waitFor();
  assert.equal(await cta.getAttribute("href"), productUrl);
  const editedUrl = "https://192.0.2.42/featured%20product?ref=launch%20day#details!";
  const editedLabel = "192.0.2.42/featured product?ref=launch day#details!";
  for (const invalidUrl of ["http://example.com", "https://someone@example.com", "https://localhost"]) {
    await linkField.fill(invalidUrl);
    assert.equal(await linkField.getAttribute("aria-invalid"), "true");
    assert.ok(await downloadButton.isDisabled());
  }
  const oversizedLink = `https://example.com/${"x".repeat(videoUrlLimit)}`;
  await linkField.selectText();
  await page.keyboard.insertText(oversizedLink);
  assert.equal(await linkField.inputValue(), oversizedLink);
  assert.equal(await linkField.getAttribute("aria-invalid"), "true");
  await page.getByText(`Use a link of at most ${videoUrlLimit.toLocaleString("en-US")} characters.`, { exact: true }).waitFor();
  assert.ok(await downloadButton.isDisabled());
  await linkField.fill("");
  assert.equal(await linkField.getAttribute("aria-invalid"), "false");
  await cta.waitFor({ state: "detached" });
  assert.ok(await downloadButton.isEnabled());
  await linkField.fill(editedUrl);
  await preview.locator(`a[href="${editedUrl}"]`).waitFor();
  for (const copy of ["Shop.", "Visit example.com.", "https://shop.example.com/new?item=7#details"]) {
    await page.getByLabel("Scene copy").fill(copy);
    const renderedCopy = preview.getByText(copy, { exact: true });
    await renderedCopy.waitFor();
    assert.equal(await renderedCopy.evaluate((element) => element.closest("a")), null);
    assert.equal(await cta.getAttribute("href"), editedUrl);
  }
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
  const exportedCtaCopy = "Visit our featured product!";
  await page.getByLabel("Scene copy").fill(exportedCtaCopy);
  await preview.getByText(exportedCtaCopy, { exact: true }).waitFor();
  const wrappedLabel = `example.com/${"product".repeat(20)}?ref=promo#details`;
  await linkField.fill(`https://${wrappedLabel}`);
  const wrappedCta = preview.getByRole("link", { name: wrappedLabel, exact: true });
  await wrappedCta.waitFor();
  assert.ok(await wrappedCta.evaluate((anchor) => anchor.getClientRects().length > 1));
  const longLink = `https://example.com/${"W".repeat(1900)}?ref=promo#details`;
  await linkField.fill(longLink);
  const shortenedCta = preview.getByRole("link", { name: /^example\.com\/W+…W+\?ref=promo#details$/ });
  await shortenedCta.waitFor();
  assert.equal(await shortenedCta.getAttribute("href"), longLink);
  assert.ok((await shortenedCta.textContent()).length < new URL(longLink).pathname.length);
  await assertSceneTextFits(preview.getByRole("heading", { name: "Take a closer look" }));
  await linkField.fill(editedUrl);
  await preview.getByRole("link", { name: editedLabel, exact: true }).waitFor();
  assert.equal(await cta.getAttribute("href"), editedUrl);

  const longTitle = "新機能のご紹介".repeat(titleLimit).slice(0, titleLimit);
  const longCopy = "チームの意思決定をひとつの場所にまとめます。".repeat(copyLimit).slice(0, copyLimit);
  await page.getByRole("button", { name: "Intro", exact: true }).click();
  await page.getByLabel("Scene title").fill(longTitle);
  await page.getByLabel("Scene copy").fill(longCopy);
  await preview.getByText(longCopy, { exact: true }).waitFor();
  await assertSceneTextFits(preview.getByRole("heading", { name: longTitle }));

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    downloadButton.click(),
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
  assert.equal(await exportedCta.textContent(), editedLabel);
  assert.equal(await exportedCta.getAttribute("href"), editedUrl);
  assert.equal(await exported.locator("#scene-3 .copy").first().textContent(), exportedCtaCopy);
  await exported.getByText(longCopy, { exact: true }).waitFor();
  await assertSceneTextFits(exported.getByRole("heading", { name: longTitle }));
  const denseCta = await exported.locator("#scene-3 .content").evaluate((content, { title, copy }) => {
    content.style.maxWidth = "240px";
    content.querySelector("h1").textContent = title;
    content.querySelector(".copy").textContent = copy;
    window.dispatchEvent(new CustomEvent("hf-seek", { detail: { time: 9 } }));
    const link = content.querySelector("a");
    return { scale: Number(content.style.getPropertyValue("--text-scale")), label: link.textContent, href: link.getAttribute("href") };
  }, { title: longTitle, copy: longCopy });
  assert.deepEqual(denseCta, { scale: 0.75, label: "1…!", href: editedUrl });
  await exported.close();
  console.log("✓ Full-length Japanese scene title and copy fit in the preview and downloaded composition");
  console.log("✓ CTA Link is prefilled, validates HTTPS URLs, and independently updates preview and export without parsing scene copy");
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

  const section = page.getByRole("region", { name: "Video Processing" });
  const verify = section.getByRole("button", { name: "Verify (ffprobe)" });
  const exportMp4 = section.getByRole("button", { name: "Process & Export MP4" });
  const video = { name: "sample.mp4", mimeType: "video/mp4", buffer: Buffer.from("sample video") };
  let status = { configured: false, healthy: false };
  await page.route("**/api/videos/backend", (route) => route.fulfill({ json: status }));
  await page.reload();
  await section.getByText("Backend not configured", { exact: true }).waitFor();
  await section.getByLabel("Video file").setInputFiles(video);
  assert.ok(await verify.isDisabled());
  assert.ok(await exportMp4.isDisabled());

  status = { configured: true, healthy: false };
  await page.reload();
  await section.getByText("Backend offline", { exact: true }).waitFor();
  assert.ok(await verify.isDisabled());

  status = { configured: true, healthy: true, tools: { auto_editor: true, ffprobe: true } };
  const metadata = { valid: true, width: 320, height: 180, duration: 3, fps: 12, videoCodec: "h264", audioCodec: "aac", hasVideo: true, hasAudio: true };
  await page.route("**/api/videos/probe", (route) => route.fulfill({ json: metadata }));
  await page.route("**/api/videos/captions", (route) => route.fulfill({ json: { text: "", srt: "", vtt: "WEBVTT\n\n" } }));
  let failed = true;
  await page.route("**/api/videos/process", (route) => failed
    ? route.fulfill({ status: 422, json: { error: "Silence removal failed." } })
    : route.fulfill({
      body: video.buffer,
      headers: { "Content-Type": "video/mp4", "X-Video-Probe": JSON.stringify({ ...metadata, width: 1080, height: 1920 }) },
    }));
  await page.reload();
  await section.getByText("Backend connected", { exact: true }).waitFor();
  await section.getByText("auto-editor", { exact: true }).waitFor();
  assert.ok(await verify.isDisabled());
  await section.getByLabel("Video file").setInputFiles(video);
  await verify.click();
  await section.getByText("Resolution: 320 × 180").waitFor();
  await section.getByRole("button", { name: "Generate Captions (faster-whisper)" }).click();
  await section.getByText("No speech was detected.").waitFor();
  const [vtt] = await Promise.all([page.waitForEvent("download"), section.getByRole("button", { name: "Download .vtt" }).click()]);
  assert.equal(vtt.suggestedFilename(), "captions.vtt");
  await section.getByRole("checkbox", { name: "Reframe to 9:16 vertical" }).check();
  await section.getByLabel("Start (s)").fill("0.5");
  await exportMp4.click();
  await section.getByText("Silence removal failed.").waitFor();
  failed = false;
  await exportMp4.click();
  await section.getByText("Resolution: 1080 × 1920").waitFor();
  await section.getByLabel("Processed video preview").waitFor();
  const [mp4] = await Promise.all([page.waitForEvent("download"), section.getByRole("link", { name: "Download MP4" }).click()]);
  assert.equal(mp4.suggestedFilename(), "processed.mp4");
  console.log("✓ Video Processing handles backend states, a probe result, empty captions and WebVTT download, an export error, and MP4 preview wiring and download");

  const addVoice = page.getByRole("button", { name: "Add Voice" });
  const voiceover = page.getByRole("region", { name: "Voiceover" });
  await page.route("**/api/videos/voices", (route) => route.fulfill({
    json: { voices: [{ voice_id: "fixture-voice", name: "Fixture voice" }], provider: "elevenlabs" },
  }));
  await addVoice.click();
  await voiceover.getByLabel("Or upload an audio file").setInputFiles({
    name: "voice.wav", mimeType: "audio/wav", buffer: Buffer.from("sample audio"),
  });
  await voiceover.getByRole("button", { name: "Transcribe (ASR)" }).click();
  const transcript = voiceover.getByRole("textbox", { name: "Transcript" });
  await transcript.fill("Edited transcript.");
  await voiceover.getByRole("button", { name: "AI Script & TTS" }).click();
  const script = voiceover.getByRole("textbox", { name: "Script", exact: true });
  await script.fill("Unsaved promo script.");
  await addVoice.click();
  await voiceover.waitFor({ state: "hidden" });
  assert.equal(await addVoice.getAttribute("aria-expanded"), "false");
  await addVoice.click();
  assert.equal(await script.inputValue(), "Unsaved promo script.");
  await voiceover.getByRole("combobox", { name: "Voice", exact: true }).click();
  await page.getByRole("option", { name: "Fixture voice" }).click();
  const tts = page.waitForRequest((request) => request.url().endsWith("/api/videos/tts"));
  await page.route("**/api/videos/tts", (route) => route.fulfill({
    contentType: "audio/mpeg", body: Buffer.from("//MYxA==", "base64"),
  }));
  await voiceover.getByRole("button", { name: "Generate Voice (TTS)" }).click();
  assert.deepEqual((await tts).postDataJSON(), { text: "Unsaved promo script.", lang: "en", voice_id: "fixture-voice" });
  await voiceover.getByRole("link", { name: "Download .mp3" }).waitFor();
  await voiceover.getByRole("button", { name: "Record & ASR" }).click();
  assert.equal(await transcript.inputValue(), "Edited transcript.");
  assert.equal(await voiceover.getByRole("link", { name: "Download .wav" }).getAttribute("download"), "voice.wav");
  console.log("✓ Collapsing Add Voice preserves the selected mode, unsaved script and transcript, and uploaded audio");
} finally {
  await browser.close();
}
