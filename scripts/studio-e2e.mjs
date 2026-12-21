import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { zipSync } from "three/addons/libs/fflate.module.js";

const base = new URL(process.env.BASE_URL || "http://localhost:8787").origin;
const dir = await mkdtemp(join(tmpdir(), "turntable-test-"));
const chrome = spawn(process.env.CHROME_BIN || "google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--use-angle=swiftshader",
  "--window-size=1280,1050", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "about:blank",
]);
let socket;

function glb(texture) {
  const positions = Buffer.alloc(36);
  [-1, -1, 0, 1, -1, 0, 0, 1, 0].forEach((n, i) => positions.writeFloatLE(n, i * 4));
  const uv = Buffer.alloc(texture ? 24 : 0);
  if (texture) [0, 1, 1, 1, .5, 0].forEach((n, i) => uv.writeFloatLE(n, i * 4));
  const model = JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [texture ? { attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 } : { attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: positions.length + uv.length }],
    bufferViews: [{ buffer: 0, byteLength: 36, target: 34962 }, ...(texture ? [{ buffer: 0, byteOffset: 36, byteLength: 24, target: 34962 }] : [])],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
      ...(texture ? [{ bufferView: 1, componentType: 5126, count: 3, type: "VEC2" }] : [])],
    ...(texture && { images: [{ uri: texture }], textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }] }),
  });
  const json = Buffer.from(model.padEnd(Math.ceil(model.length / 4) * 4));
  const header = Buffer.alloc(20);
  header.write("glTF"); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + positions.length + uv.length, 8);
  header.writeUInt32LE(json.length, 12); header.write("JSON", 16);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(positions.length + uv.length); chunk.write("BIN\0", 4);
  return Buffer.concat([header, json, chunk, positions, uv]);
}

function usdz() {
  const root = Buffer.from(`#usda 1.0
(
    defaultPrim = "Scan"
    metersPerUnit = 1
    upAxis = "Z"
)
def Mesh "Scan"
{
    uniform token subdivisionScheme = "none"
    point3f[] points = [(-1, -1, 0), (1, -1, 0), (1, 1, 0), (-1, 1, 0), (-1, -1, 2), (1, -1, 2), (1, 1, 2), (-1, 1, 2)]
    int[] faceVertexCounts = [4, 4, 4, 4, 4, 4]
    int[] faceVertexIndices = [3, 2, 1, 0, 4, 5, 6, 7, 0, 1, 5, 4, 1, 2, 6, 5, 2, 3, 7, 6, 3, 0, 4, 7]
}
`);
  const filename = "scan.usda";
  const extra = { 0x1986: new Uint8Array(64 - 30 - filename.length - 4) };
  return Buffer.from(zipSync({ [filename]: [root, { extra }] }, { level: 0 }));
}

try {
  const debuggerUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Chrome did not start.")), 15000);
    chrome.on("error", reject);
    chrome.stderr.on("data", (text) => {
      const address = String(text).match(/DevTools listening on (ws:\/\/[^/]+)/);
      if (address) { clearTimeout(timeout); resolve(address[1].replace("ws:", "http:")); }
    });
  });
  const tabs = await (await fetch(`${debuggerUrl}/json/list`)).json();
  socket = new WebSocket(tabs.find(({ type }) => type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  let index = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const item = JSON.parse(data);
    const waiter = pending.get(item.id);
    if (waiter) { pending.delete(item.id); waiter(item); }
  });
  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++index;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome timed out: ${method}`)); }, 25000);
    pending.set(id, (item) => { clearTimeout(timer); if (item.error) reject(new Error(item.error.message)); else resolve(item.result); });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const run = async (fn, ...args) => {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await cdp("Runtime.evaluate", { expression, userGesture: true, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(result.description);
    return result.value;
  };
  const until = async (fn, ...args) => {
    for (let i = 0; i < 100; i++) {
      try { const result = await run(fn, ...args); if (result) return result; }
      catch (error) { if (!/context|document is not/i.test(error.message)) throw error; }
      await delay(200);
    }
    throw new Error(`Browser condition not met: ${fn}`);
  };
  const api = (path, method, data) => run(async (path, method, data) => {
    const response = await fetch(path, {
      method, ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
    });
    return { status: response.status, data: await response.json() };
  }, path, method, data);
  const button = (label) => run((label) => {
    const b = [...document.querySelectorAll("button,[role=button]")].find((item) => item.textContent.trim().startsWith(label));
    if (!b || b.disabled || b.getAttribute("aria-disabled") === "true") throw new Error(`Button unavailable: ${label}`);
    b.click();
  }, label);
  const clickFullscreen = async (label) => {
    const { x, y } = await run((label) => {
      const control = document.querySelector(`button[aria-label="${label}"]`);
      if (!control || control.disabled) throw new Error(`Fullscreen control unavailable: ${label}`);
      control.scrollIntoView({ block: "nearest" });
      const { left, top, width, height } = control.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2 };
    }, label);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  };
  const waitHeading = (name) => until((name) => [...document.querySelectorAll("h1,h2")].some((h) => h.textContent === name), name);
  const frame = () => run(() => document.querySelector("canvas").toDataURL());
  const changed = (before) => until((before) => document.querySelector("canvas").toDataURL() !== before, before);
  const shadowRatio = () => {
    const stage = document.querySelector("canvas"), probe = document.createElement("canvas");
    probe.width = stage.width; probe.height = stage.height;
    const ctx = probe.getContext("2d");
    ctx.drawImage(stage, 0, 0);
    const red = (x) => ctx.getImageData(Math.round(x * stage.width), Math.round(.54 * stage.height), 1, 1).data[0];
    return red(.5) / red(.555);
  };
  const capture = async (name) => {
    if (!process.env.STUDIO_SCREENSHOTS) return;
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    await writeFile(join(process.env.STUDIO_SCREENSHOTS, name + ".png"), Buffer.from(data, "base64"));
  };
  const soundtrack = async (option) => {
    await run(() => {
      const label = [...document.querySelectorAll("label")].find((label) => label.textContent === "Soundtrack");
      label.closest(".MuiFormControl-root").querySelector("[role=combobox]")
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    await until((option) => {
      const item = [...document.querySelectorAll("[role=option]")].find((item) => item.textContent === option);
      if (!item) return false;
      item.click();
      return true;
    }, option);
  };
  const upload = (name, bytes, mime, label = "Upload 3D model or product image") => run((name, bytes, mime, label) => {
    const picker = document.querySelector(`input[type=file][aria-label="${label}"]`);
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: mime }));
    picker.files = files.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  }, name, bytes.toString("base64"), mime, label);
  await cdp("Page.navigate", { url: base });
  await until(() => Boolean(document.querySelector("a[href='#studio']")));
  assert.equal((await api("/api/studio/assets", "GET")).status, 401);
  const signup = await api("/api/auth/signup", "POST", { email: `studio-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() });
  assert.equal(signup.status, 201);
  assert.equal((await api("/api/auth/me/tutorial", "PUT")).status, 200);
  assert.deepEqual((await api("/api/studio/assets", "GET")).data, { assets: [] });
  const campaign = await api("/api/campaigns", "POST", { title: "Studio Fixture", url: "https://example.com", description: "A browser test fixture for the 3D product studio." });
  assert.equal(campaign.status, 201);
  const studioUrl = `${base}/studio?campaign=${campaign.data.campaign.id}`;
  await cdp("Page.navigate", { url: studioUrl });
  await waitHeading("3D Product Turntable Studio");
  await waitHeading("Aeropod");
  await until(() => document.querySelector("canvas")?.getContext("webgl2")?.getParameter(7938));
  const framedSize = await run(() => {
    const canvas = document.querySelector("canvas");
    return [canvas.width, canvas.height];
  });
  const fillsScreen = (mode) => {
    const canvas = document.querySelector("canvas");
    if (canvas.parentElement.dataset.fullscreen !== mode) return false;
    const { width, height } = canvas.getBoundingClientRect();
    return width > 0 && height > 0 && Math.abs(width - innerWidth) < 2 && Math.abs(height - innerHeight) < 2
      && Math.abs(canvas.width / canvas.height - width / height) < .01;
  };
  const framed = (size) => {
    const canvas = document.querySelector("canvas");
    const { width, height } = canvas.getBoundingClientRect();
    return !canvas.parentElement.dataset.fullscreen && canvas.width === size[0] && canvas.height === size[1]
      && Math.abs(width / height - size[0] / size[1]) < .01;
  };
  await clickFullscreen("Full screen");
  await until(() => document.fullscreenElement === document.querySelector("canvas").parentElement);
  await until(fillsScreen, "native");
  await run(() => document.querySelector("button[aria-label='Pause rotation']").click());
  await until(() => !document.querySelector("input[type=checkbox]").checked);
  await run(() => document.querySelector("button[aria-label='Resume rotation']").click());
  await until(() => document.querySelector("input[type=checkbox]").checked);
  await clickFullscreen("Exit full screen");
  await until(framed, framedSize);

  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 700, deviceScaleFactor: 1, mobile: false });
  await run(() => {
    document.querySelector("canvas").parentElement.requestFullscreen = () => Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
  });
  await clickFullscreen("Full screen");
  await until(fillsScreen, "fallback");
  assert.equal(await run(() => document.fullscreenElement), null);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(framed, framedSize);
  assert.equal(await run(() => document.activeElement?.getAttribute("aria-label")), "Full screen");
  await cdp("Emulation.clearDeviceMetricsOverride");
  console.log("✓ Native and fallback full screen resized the 3D canvas, kept rotation controls available, and restored the framed preview");

  await run(() => document.querySelector("input[type=checkbox]").click());
  const sampleFrame = await frame();
  await button("Chrono Dial");
  await waitHeading("Chrono Dial");
  await changed(sampleFrame);
  const chronoFrame = await frame();
  await button("Coca-Cola");
  await waitHeading("Coca-Cola");
  await changed(chronoFrame);
  await capture("turntable-coca-cola");
  const texture = await run(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ce875b";
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#4d3423";
    ctx.fillRect(49, 20, 32, 88);
    return canvas.toDataURL();
  });
  const canFrame = await frame();
  await upload("textured.glb", glb(texture), "model/gltf-binary");
  await waitHeading("textured.glb");
  await changed(canFrame);
  const originalShadow = await run(shadowRatio);
  assert.ok(originalShadow > .1 && originalShadow < .85, `Expected visible baked shadow; ratio was ${originalShadow}`);
  await capture("turntable-original-shadow");
  await button("AI enhance textures");
  await until(() => document.querySelector("[role=status]")?.textContent.includes("Local shadow reduction applied"));
  assert.ok(await run(shadowRatio) > originalShadow + .03, "Expected the dark texture region to lighten relative to its surroundings");
  await capture("turntable-shadow-reduction");
  await button("Restore original textures");
  await until(() => document.querySelector("button") && ![...document.querySelectorAll("button")].some((item) => item.textContent === "Restore original textures"));
  await delay(200);
  assert.ok(Math.abs(await run(shadowRatio) - originalShadow) < .035, "Expected the original texture contrast to return");
  console.log("✓ Coca-Cola rendered; baked texture shadow reduction changed the model preview and restored the original");
  const stl = "solid triangle\nfacet normal 0 0 1\nouter loop\nvertex -1 -1 0\nvertex 1 -1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid triangle";
  for (const [name, content, mime] of [
    ["triangle.glb", glb(), "model/gltf-binary"],
    ["triangle.stl", Buffer.from(stl), "model/stl"],
    ["product.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="250" height="175"><rect width="250" height="175" fill="orange"/><circle cx="125" cy="87" r="45" fill="navy"/></svg>'), "image/svg+xml"],
  ]) {
    const before = await frame();
    await upload(name, content, mime);
    await waitHeading(name);
    await changed(before);
  }
  await upload("bad.stl", Buffer.from("broken"), "model/stl");
  await until(() => /Could not open|displayable geometry/.test(document.querySelector("[role=alert]")?.textContent ?? ""));
  await waitHeading("product.svg");
  console.log("✓ Landing, studio, built-in model, GLB, STL and image uploads rendered; invalid upload kept the prior asset");
  assert.equal(await run(() => document.querySelector("input[type=file]").accept.split(",").includes(".usdz")), true);
  const beforeUsdz = await frame();
  await upload("scan.USDZ", usdz(), "model/vnd.usdz+zip");
  await waitHeading("scan.USDZ");
  await changed(beforeUsdz);
  await upload("bad.usdz", Buffer.from("not a USDZ archive"), "model/vnd.usdz+zip");
  await until(() => [...document.querySelectorAll("[role=alert]")].some((alert) => alert.textContent.includes("Could not open this USDZ")));
  await waitHeading("scan.USDZ");
  console.log("✓ Aligned USDZ archive rendered; malformed USDZ kept the prior scan");
  const job = "fc-MOCK.1999999999." + "0".repeat(64);
  const generationRequests = [];
  const imagePosted = Promise.withResolvers();
  const completion = Promise.withResolvers();
  let returningToStudio = false;
  let statusChecks = 0;
  const intercept = async ({ data }) => {
    const event = JSON.parse(data);
    if (event.method !== "Fetch.requestPaused") return;
    const { requestId, request } = event.params;
    const path = new URL(request.url).pathname;
    generationRequests.push(path);
    const reply = (body, type = "application/json", responseCode = 200) => cdp("Fetch.fulfillRequest", {
      requestId, responseCode, responseHeaders: [{ name: "Content-Type", value: type }],
      body: (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))).toString("base64"),
    });
    if (path.endsWith("/image-to-3d")) {
      assert.equal(request.method, "POST");
      assert.equal(new Headers(request.headers).get("content-type"), "image/png");
      imagePosted.resolve(() => reply({ job }, "application/json", 202));
    } else if (path.endsWith("/outputs/0")) {
      await reply(glb(), "model/gltf-binary");
    } else {
      if (returningToStudio) {
        completion.resolve(() => reply({ status: "completed", outputs: [{ type: "model/gltf-binary" }] }));
      } else if (++statusChecks === 1) {
        await reply({ status: "running" });
      } else {
        await reply({ error: "Service temporarily unavailable." }, "application/json", 503);
      }
    }
  };
  let mockError;
  const onMock = (event) => { void intercept(event).catch((error) => { mockError = error; imagePosted.resolve(() => { throw error; }); }); };
  socket.addEventListener("message", onMock);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: base + "/api/comfyui-studio/jobs/*" }] });
  await button("Generate 3D from image");
  await upload("product.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+pN2kAAAAASUVORK5CYII=", "base64"), "image/png", "Image for 3D generation");
  await until(() => /product\.png\s*Processing/.test(document.querySelector("[aria-label='Generated 3D models']")?.textContent));
  assert.ifError(mockError);
  await (await imagePosted.promise)();
  const pendingKey = `social-promote:studio-image-to-3d:${signup.data.user.id}`;
  await until((key) => localStorage.getItem(key), pendingKey);
  await until(() => document.querySelector("[aria-label='Generated 3D models']")?.textContent.includes("Reopen Studio to resume checking."));
  assert.equal(JSON.parse(await run((key) => localStorage.getItem(key), pendingKey))?.job, job);
  await cdp("Page.navigate", { url: base });
  await until(() => location.pathname === "/" && !document.querySelector("[aria-label='Generated 3D models']"));
  returningToStudio = true;
  await cdp("Page.navigate", { url: studioUrl });
  await waitHeading("Aeropod");
  await until(() => /product\.png\s*Processing/.test(document.querySelector("[aria-label='Generated 3D models']")?.textContent));
  await run(() => document.querySelector("input[type=checkbox]").click());
  const beforeGenerated = await frame();
  await (await completion.promise)();
  await waitHeading("product.glb");
  await changed(beforeGenerated);
  await until(() => document.querySelector("[aria-label='Generated 3D models']")?.textContent.includes("Model ready"));
  assert.ifError(mockError);
  assert.equal(generationRequests.filter((path) => path.endsWith("/image-to-3d")).length, 1);
  assert.deepEqual(generationRequests.slice(-2), [`/api/comfyui-studio/jobs/${job}`, `/api/comfyui-studio/jobs/${job}/outputs/0`]);
  assert.equal(await run((key) => localStorage.getItem(key), pendingKey), null);
  await cdp("Fetch.disable");
  socket.removeEventListener("message", onMock);
  console.log("✓ Mocked image generation showed a pending row, polled the job and staged the resulting GLB");
  console.log("✓ Returning to Studio resumed the pending image job without resubmitting and cleared it on completion");
  console.log("✓ A temporary status error retained the pending image job");
  await upload("scan.USDZ", usdz(), "model/vnd.usdz+zip");
  await waitHeading("scan.USDZ");
  await button("Cyberpunk Neon");
  await until(() => [...document.querySelectorAll("button[aria-pressed=true]")].some((button) => button.textContent.includes("Cyberpunk Neon")));
  const input = await run(() => {
    const i = document.querySelector("input[aria-labelledby=light-intensity]");
    i.focus();
    return i.value;
  });
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await until((value) => document.querySelector("input[aria-labelledby=light-intensity]").value !== value, input);
  await button("9:16");
  await until(() => document.querySelector("canvas").height > document.querySelector("canvas").width);
  await run(() => document.querySelector("input[type=checkbox]").click());
  await soundtrack("Soft Focus · mellow synth");
  const presetUrl = await until(() => document.querySelector("audio")?.src);
  await soundtrack("Upload your own");
  await until(() => !document.querySelector('[role="listbox"]'));
  await run(() => {
    const picker = document.querySelector('input[aria-label="Upload soundtrack"]');
    picker.click = () => { picker.dataset.opened = "true"; };
    const button = [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "Choose audio file");
    button.focus();
  });
  assert.equal(await run(() => document.activeElement.textContent.trim()), "Choose audio file");
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await until(() => document.querySelector('input[aria-label="Upload soundtrack"]').dataset.opened === "true");
  await run(async (presetUrl) => {
    const content = await (await fetch(presetUrl)).blob();
    const files = new DataTransfer();
    files.items.add(new File([content], "custom-track.mp3", { type: "audio/mpeg" }));
    const picker = document.querySelector('input[aria-label="Upload soundtrack"]');
    picker.files = files.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  }, presetUrl);
  await until(() => document.querySelector("audio")?.src.startsWith("blob:"));
  await soundtrack("Soft Focus · mellow synth");
  await until((source) => document.querySelector("audio")?.src === source, presetUrl);
  await run(() => document.querySelector('audio').scrollIntoView({ block: "center" }));
  await capture("turntable-soundtrack");
  await button("Record & Export Video");
  await until(() => [...document.querySelectorAll("[role=alert]")].some((alert) => alert.textContent.includes("Video saved and attached")));
  await until(() => document.querySelector("video")?.videoWidth === 720);
  const { data: { assets } } = await api("/api/studio/assets", "GET");
  assert.equal(assets.length, 1);
  const [asset] = assets;
  assert.equal(asset.campaign_id, campaign.data.campaign.id);
  assert.equal(asset.asset_kind, "usdz");
  assert.equal(asset.lighting_preset, "cyberpunk-neon");
  assert.equal(asset.aspect_ratio, "9:16");
  assert.equal((await api("/api/auth/me", "GET")).data.user.credits, signup.data.user.credits - 2);
  assert.equal((await api("/api/studio/exports", "POST", { title: "Invalid" })).status, 400);
  const code = new URL(asset.shareUrl).searchParams.get("asset");
  const media = `${base}/api/studio/shared/${code}/video`;
  const full = await fetch(media);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), asset.mime_type);
  assert.equal(full.headers.get("cache-control"), "no-store");
  assert.equal(full.headers.get("x-content-type-options"), "nosniff");
  const bytes = Buffer.from(await full.arrayBuffer());
  assert.ok(bytes.length > 1024, "Expected recorded video data");
  const ranged = await fetch(media, { headers: { Range: "bytes=1-20" } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("cache-control"), "no-store");
  assert.equal(ranged.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), bytes.subarray(1, 21));
  await cdp("Page.navigate", { url: asset.shareUrl });
  await waitHeading("scan.USDZ");
  await until(() => document.querySelector("video")?.videoWidth === 720);
  assert.equal(await run(async () => {
    const video = document.querySelector("video");
    const audio = new AudioContext();
    try {
      const meter = audio.createAnalyser(), mute = audio.createGain();
      mute.gain.value = 0;
      audio.createMediaElementSource(video).connect(meter).connect(mute).connect(audio.destination);
      await Promise.all([audio.resume(), video.play()]);
      const wave = new Float32Array(meter.fftSize);
      for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        meter.getFloatTimeDomainData(wave);
        if (wave.some((sample) => Math.abs(sample) > .005)) return true;
      }
      return false;
    } finally { video.pause(); await audio.close(); }
  }), true, "Expected audible music in the shared video");
  assert.equal((await api(`/api/studio/assets/${asset.id}`, "DELETE")).status, 200);
  assert.equal((await fetch(media)).status, 404);
  console.log("✓ Lighting preset, intensity slider, portrait framing, music upload preview, audible soundtrack in shared video, credit debit, campaign attachment, and revocable share worked");
  await cdp("Page.navigate", { url: `${base}/studio?campaign=unknown-campaign` });
  await waitHeading("3D Product Turntable Studio");
  await until(() => {
    const label = [...document.querySelectorAll("label")].find((item) => item.textContent === "Attach to campaign (optional)");
    const select = label?.closest(".MuiFormControl-root")?.querySelector("[role=combobox]");
    return select?.nextElementSibling instanceof HTMLInputElement && select.nextElementSibling.value === "";
  });
  await button("Record & Export Video");
  await until(() => [...document.querySelectorAll("[role=alert]")].some((alert) => alert.textContent.includes("Video saved. Copy its share link below.")));
  const { data: { assets: [unattached] } } = await api("/api/studio/assets", "GET");
  assert.equal(unattached.campaign_id, null);
  assert.equal((await api(`/api/studio/assets/${unattached.id}`, "DELETE")).status, 200);
  console.log("✓ Unknown campaign links record a video without a campaign attachment");
} finally {
  socket?.close();
  if (chrome.pid && chrome.exitCode === null) { chrome.kill(); await once(chrome, "exit"); }
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
