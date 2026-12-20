import assert from "node:assert/strict";
import test from "node:test";
import { app } from "../worker/index.ts";

const portal = "https://portal.example";
const backend = "https://video.example";
const env = {
  SITE_URL: portal,
  DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id: "video-user" }) }) }) },
};
const configured = { ...env, VIDEO_BACKEND_URL: `${backend}/`, VIDEO_BACKEND_TOKEN: "fixture-token" };
const headers = { Cookie: `__Host-promote=${"a".repeat(43)}`, Origin: portal };
const file = new File(["sample"], "sample.mp4", { type: "video/mp4" });
const actions = {
  probe: {},
  captions: { language: "en", model: "tiny" },
  process: { removeSilence: "true", reframe916: "true", burnCaptions: "false", startSec: "0.5", endSec: "2" },
};

function call(path, bindings = env, fields) {
  const body = fields && new FormData();
  if (body) {
    body.set("file", file);
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
  }
  return app.fetch(new Request(`${portal}/api/videos/${path}`, { method: body ? "POST" : "GET", headers, body }), bindings);
}

test("video backend routes require a signed-in portal session", async () => {
  for (const path of ["backend", ...Object.keys(actions)]) {
    const result = await app.fetch(new Request(`${portal}/api/videos/${path}`, {
      method: path === "backend" ? "GET" : "POST", headers: { Origin: portal },
    }), configured);
    assert.equal(result.status, 401);
  }
});

test("video backend reports unconfigured and all POST routes fail closed if either binding is missing", async (t) => {
  const outbound = t.mock.method(globalThis, "fetch", () => assert.fail("Unconfigured backend must not receive requests"));
  for (const bindings of [{ ...configured, VIDEO_BACKEND_URL: undefined }, { ...configured, VIDEO_BACKEND_TOKEN: undefined }]) {
    const health = await call("backend", bindings);
    assert.deepEqual(await health.json(), { configured: false, healthy: false });
    for (const [action, fields] of Object.entries(actions)) {
      const result = await call(action, bindings, fields);
      assert.equal(result.status, 503);
      assert.deepEqual(await result.json(), { error: "Video processing backend is not configured." });
    }
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test("configured health uses a five-second timeout and handles healthy, unreachable and invalid responses", async (t) => {
  const signal = new AbortController().signal;
  t.mock.method(AbortSignal, "timeout", (duration) => {
    assert.equal(duration, 5000);
    return signal;
  });
  const data = { ok: true, busy: true, tools: { ffmpeg: true, auto_editor: false } };
  const fixtures = [
    () => Response.json(data),
    () => { throw new Error("connection refused"); },
    () => new Response("not found", { status: 404 }),
    () => new Response("invalid JSON"),
  ];
  const outbound = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, `${backend}/health`);
    assert.equal(init.signal, signal);
    assert.equal(new Headers(init.headers).has("Authorization"), false);
    return fixtures.shift()();
  });
  assert.deepEqual(await (await call("backend", configured)).json(), { configured: true, healthy: true, busy: true, tools: data.tools });
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await call("backend", configured);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { configured: true, healthy: false, busy: false, tools: null });
  }
  assert.equal(outbound.mock.callCount(), 4);
});

test("video uploads stream multipart data with the backend Bearer token and forward JSON and MP4 metadata", async (t) => {
  const probe = { valid: true, width: 1080, height: 1920 };
  const captions = { text: "Hello", srt: "srt", vtt: "vtt" };
  const content = Uint8Array.of(0, 1, 2, 255);
  const mp4Headers = {
    "Content-Type": "video/mp4",
    "Content-Disposition": 'attachment; filename="processed.mp4"',
    "X-Video-Probe": JSON.stringify(probe),
  };
  const outbound = t.mock.method(globalThis, "fetch", async (url, init) => {
    const action = url.split("/").at(-1);
    assert.equal(url, `${backend}/v1/${action}`);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    const sent = new Headers(init.headers);
    assert.equal(sent.get("Authorization"), "Bearer fixture-token");
    assert.equal(sent.has("Cookie"), false);
    const form = await new Response(init.body, { headers: sent }).formData();
    const upload = form.get("file");
    assert.equal(upload.name, file.name);
    assert.equal(upload.type, file.type);
    assert.equal(await upload.text(), await file.text());
    form.delete("file");
    assert.deepEqual(Object.fromEntries(form), actions[action]);
    return action === "process"
      ? new Response(content, { headers: { ...mp4Headers, "Set-Cookie": "unexpected=1" } })
      : Response.json(action === "probe" ? probe : captions);
  });
  assert.deepEqual(await (await call("probe", configured, actions.probe)).json(), probe);
  assert.deepEqual(await (await call("captions", configured, actions.captions)).json(), captions);
  const result = await call("process", configured, actions.process);
  assert.equal(result.status, 200);
  for (const [name, value] of Object.entries(mp4Headers)) assert.equal(result.headers.get(name), value);
  assert.equal(result.headers.get("Set-Cookie"), null);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), content);
  assert.equal(outbound.mock.callCount(), 3);
});

test("video uploads reject non-multipart and map upstream failures to portal errors", async (t) => {
  const fixtures = [
    () => Response.json({ detail: "The upload is too large." }, { status: 413 }),
    () => Response.json({ detail: "Silence removal failed." }, { status: 422 }),
    () => Response.json({ detail: "The video processor is busy." }, { status: 503 }),
    () => Response.json({ detail: "private detail" }, { status: 401 }),
    () => { throw new Error("private detail"); },
    () => new Response("invalid JSON"),
    () => new Response("not video"),
  ];
  t.mock.method(globalThis, "fetch", async () => fixtures.shift()());
  const wrongType = await app.fetch(new Request(`${portal}/api/videos/probe`, { method: "POST", headers, body: "sample" }), configured);
  assert.equal(wrongType.status, 415);
  for (const [action, status, error] of [
    ["probe", 413, "The upload is too large."],
    ["process", 422, "Silence removal failed."],
    ["captions", 503, "The video processor is busy."],
    ["probe", 502, "The video processing backend could not complete the request."],
    ["probe", 502, "Could not reach the video processing backend."],
    ["captions", 502, "The video processing backend returned invalid JSON."],
    ["process", 502, "The video processing backend did not return an MP4."],
  ]) {
    const result = await call(action, configured, actions[action]);
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), { error });
  }
});
