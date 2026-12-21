import assert from "node:assert/strict";
import test from "node:test";
import { app } from "../worker/index.ts";
import { sanitizeVideoTimeline, timelineDuration } from "../shared/video.ts";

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
  scenes: { threshold: "10", minDuration: "1" },
  timeline: { timeline: JSON.stringify({ clips: [{ start: 0, end: 2 }], captions: [] }) },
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
  const scenes = { duration: 2, total: 1, scenes: [{ number: 1, start: 0, end: 2, duration: 2 }] };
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
    return action === "process" || action === "timeline"
      ? new Response(content, { headers: { ...mp4Headers, "Set-Cookie": "unexpected=1" } })
      : Response.json({ probe, captions, scenes }[action]);
  });
  assert.deepEqual(await (await call("probe", configured, actions.probe)).json(), probe);
  assert.deepEqual(await (await call("captions", configured, actions.captions)).json(), captions);
  const result = await call("process", configured, actions.process);
  assert.equal(result.status, 200);
  for (const [name, value] of Object.entries(mp4Headers)) assert.equal(result.headers.get(name), value);
  assert.equal(result.headers.get("Set-Cookie"), null);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), content);
  assert.deepEqual(await (await call("scenes", configured, actions.scenes)).json(), scenes);
  const timeline = await call("timeline", configured, actions.timeline);
  assert.equal(timeline.status, 200);
  for (const [name, value] of Object.entries(mp4Headers)) assert.equal(timeline.headers.get(name), value);
  assert.deepEqual(new Uint8Array(await timeline.arrayBuffer()), content);
  assert.equal(outbound.mock.callCount(), 5);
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
    () => Response.json({ detail: "Invalid threshold." }, { status: 422 }),
    () => Response.json({ detail: "Invalid timeline." }, { status: 422 }),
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
    ["scenes", 422, "Invalid threshold."],
    ["timeline", 422, "Invalid timeline."],
  ]) {
    const result = await call(action, configured, actions[action]);
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), { error });
  }
});

function voice(path, data, bindings = env) {
  return app.fetch(new Request(`${portal}/api/videos/${path}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  }), bindings);
}

test("voiceover routes require a signed-in portal session", async () => {
  for (const path of ["script", "tts"]) {
    const result = await app.fetch(new Request(`${portal}/api/videos/${path}`, {
      method: "POST", headers: { Origin: portal },
    }), env);
    assert.equal(result.status, 401);
  }
});

test("voiceover routes reject empty, oversized and invalid input before invoking AI", async () => {
  const bindings = { ...env, AI: { run: () => assert.fail("Invalid input must not invoke AI") } };
  for (const [path, data] of [
    ["script", {}],
    ["script", { language: "en" }],
    ["script", { prompt: " " }],
    ["script", { prompt: "a".repeat(2001) }],
    ["script", { productName: "a".repeat(81) }],
    ["script", { pitch: "a".repeat(181) }],
    ["script", { productName: "Example", language: 2 }],
    ["tts", {}],
    ["tts", { text: " " }],
    ["tts", { text: "a".repeat(2001) }],
    ["tts", { text: "Hello", lang: "de" }],
  ]) {
    const result = await voice(path, data, bindings);
    assert.equal(result.status, 400);
    assert.equal(typeof (await result.json()).error, "string");
  }
});

test("voiceover script forwards trimmed context and returns spoken text", async () => {
  const bindings = { ...env, AI: { run: async (model, input) => {
    assert.equal(model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    assert.deepEqual(JSON.parse(input.messages[1].content), {
      prompt: "A short introduction", productName: "Example", pitch: "A smart toolkit", language: "en",
    });
    return { response: "  Meet Example, a smart toolkit.  " };
  } } };
  const result = await voice("script", {
    prompt: " A short introduction ", productName: "Example", pitch: "A smart toolkit", language: "en",
  }, bindings);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { script: "Meet Example, a smart toolkit." });
});

test("voiceover synthesis handles encoded, binary and streaming audio", async () => {
  const bytes = Uint8Array.of(0xff, 0xf3, 0x18, 0xc4);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  for (const [audio, lang] of [[{ audio: "//MYxA==" }], [bytes, "zh"], [bytes.buffer, "jp"], [stream, "kr"]]) {
    const bindings = { ...env, AI: { run: async (model, input) => {
      assert.equal(model, "@cf/myshell-ai/melotts");
      assert.deepEqual(input, { prompt: "Read this.", lang: lang ?? "en" });
      return audio;
    } } };
    const result = await voice("tts", { text: " Read this. ", lang }, bindings);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("Content-Type"), "audio/mpeg");
    assert.equal(result.headers.get("Content-Disposition"), 'attachment; filename="voiceover.mp3"');
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
  }
});

const elevenLabs = { ...env, ELEVENLABS_API_URL: "https://speech.example/elevenlabs/", ELEVENLABS_API_KEY: "test-key", ELEVENLABS_VOICE_ID: "configured" };

test("ElevenLabs-compatible synthesis prefers the selected voice, then the configured voice, then default", async (t) => {
  const bytes = Uint8Array.of(0xff, 0xf3, 0x18, 0xc4);
  const outbound = t.mock.method(globalThis, "fetch", async () => new Response(bytes, { headers: { "Content-Type": "audio/mpeg" } }));
  const bindings = { ...elevenLabs, AI: { run: () => assert.fail("Should not use Workers AI") } };
  for (const [voiceId, lang, expectedVoice, expectedLanguage] of [
    ["selected", "jp", "selected", "ja"],
    [undefined, "kr", "configured", "ko"],
    [undefined, undefined, "default", undefined],
  ]) {
    const result = await voice("tts", { text: " Hello ", lang, voice_id: voiceId }, expectedVoice === "default"
      ? { ...bindings, ELEVENLABS_VOICE_ID: undefined, ELEVENLABS_API_KEY: undefined } : bindings);
    const [url, init] = outbound.mock.calls.at(-1).arguments;
    assert.equal(url, `https://speech.example/elevenlabs/v1/text-to-speech/${expectedVoice}?output_format=mp3_44100_128`);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.get("xi-api-key"), expectedVoice === "default" ? null : "test-key");
    assert.deepEqual(JSON.parse(init.body), {
      text: "Hello", ...(expectedLanguage && { language_code: expectedLanguage, model_id: "eleven_flash_v2_5" }),
    });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("Content-Type"), "audio/mpeg");
    assert.equal(result.headers.get("Content-Disposition"), 'attachment; filename="voiceover.mp3"');
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
  }
  assert.equal((await voice("tts", { text: "Hello", voice_id: "../voices" }, bindings)).status, 400);
  assert.equal(outbound.mock.callCount(), 3);
});

test("an explicit ElevenLabs model overrides the language-specific or provider default", async (t) => {
  const outbound = t.mock.method(globalThis, "fetch", async () => new Response(Uint8Array.of(0xff), {
    headers: { "Content-Type": "audio/mpeg" },
  }));
  for (const lang of ["fr", undefined]) {
    const result = await voice("tts", { text: "Hello", lang }, { ...elevenLabs, ELEVENLABS_MODEL_ID: " voxcpm2 " });
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(outbound.mock.calls.at(-1).arguments[1].body), {
      text: "Hello", ...(lang && { language_code: lang }), model_id: "voxcpm2",
    });
  }
});

test("ElevenLabs-compatible synthesis falls back to MeloTTS on errors or invalid audio, and preserves local fixtures", async (t) => {
  const outbound = t.mock.method(globalThis, "fetch");
  const run = t.mock.fn(async () => ({ audio: "//MYxA==" }));
  for (const implementation of [
    async () => Response.redirect("https://another.example/speech"),
    async () => new Response("Unavailable", { status: 503 }),
    async () => new Response("{}"),
    async () => new Response("", { headers: { "Content-Type": "audio/mpeg" } }),
    async () => { throw new Error("Network failure"); },
  ]) {
    outbound.mock.mockImplementation(implementation);
    const result = await voice("tts", { text: "Hello", lang: "fr" }, { ...elevenLabs, AI: { run } });
    assert.equal(result.status, 200);
    assert.deepEqual(run.mock.calls.at(-1).arguments, ["@cf/myshell-ai/melotts", { prompt: "Hello", lang: "fr" }]);
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), Uint8Array.of(0xff, 0xf3, 0x18, 0xc4));
  }
  assert.equal(run.mock.callCount(), 5);
  const fixture = await voice("tts", { text: "Hello" }, { ...elevenLabs, LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" });
  assert.equal(fixture.status, 200);
  assert.equal(outbound.mock.callCount(), 6);
});

test("voice listing requires sign-in and only returns voice IDs and names", async (t) => {
  const outbound = t.mock.method(globalThis, "fetch", async () => Response.json({ voices: [
    { voice_id: "default", name: "Default", labels: {} },
    { voice_id: "saved-voice", name: "Saved voice", preview_url: "https://speech.example/preview" },
    { voice_id: "../other", name: "Invalid" },
  ] }));
  const unauthorized = await app.fetch(new Request(`${portal}/api/videos/voices`), elevenLabs);
  assert.equal(unauthorized.status, 401);
  const fallback = { voices: [], provider: "workers-ai" };
  assert.deepEqual(await (await call("voices")).json(), fallback);
  assert.equal(outbound.mock.callCount(), 0);
  const result = await call("voices", elevenLabs);
  assert.deepEqual(await result.json(), { voices: [{ voice_id: "default", name: "Default" }, { voice_id: "saved-voice", name: "Saved voice" }], provider: "elevenlabs" });
  const [url, init] = outbound.mock.calls[0].arguments;
  assert.equal(url, "https://speech.example/elevenlabs/v1/voices");
  assert.equal(init.method ?? "GET", "GET");
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers.get("xi-api-key"), "test-key");
  outbound.mock.mockImplementation(async () => new Response("Unavailable", { status: 503 }));
  assert.deepEqual(await (await call("voices", elevenLabs)).json(), fallback);
});

test("voiceover routes return 502 for provider errors and unusable results", async () => {
  for (const [path, data, invalid] of [
    ["script", { pitch: "A smart toolkit" }, { response: "  " }],
    ["tts", { text: "Hello" }, { audio: "not base64!" }],
    ["tts", { text: "Hello" }, new Uint8Array()],
  ]) {
    for (const run of [async () => invalid, async () => { throw new Error("private detail"); }]) {
      const result = await voice(path, data, { ...env, AI: { run } });
      assert.equal(result.status, 502);
      assert.doesNotMatch((await result.json()).error, /private detail/);
    }
  }
});

test("local voiceover fixtures work without an AI binding", async () => {
  const bindings = { ...env, LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" };
  const data = { productName: "Example" };
  const script = await voice("script", data, bindings);
  assert.equal(script.status, 200);
  const fixture = await script.json();
  assert.ok(fixture.script.length > 0);
  assert.deepEqual(await (await voice("script", data, bindings)).json(), fixture);
  const audio = await voice("tts", { text: fixture.script }, bindings);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("Content-Type"), "audio/mpeg");
  assert.deepEqual(new Uint8Array(await audio.arrayBuffer()).slice(0, 4), Uint8Array.of(0xff, 0xf3, 0x18, 0xc4));
});

test("VideoAgent plan requires a session and validates the prompt, mode and duration", async () => {
  const unauthenticated = await app.fetch(new Request(`${portal}/api/videos/agent/plan`, {
    method: "POST", headers: { Origin: portal },
  }), env);
  assert.equal(unauthenticated.status, 401);
  const bindings = { ...env, AI: { run: () => assert.fail("Invalid input must not invoke AI") } };
  for (const data of [{}, { prompt: " " }, { prompt: "a".repeat(2001) }, { prompt: "Edit", mode: "other" },
    { prompt: "Edit", duration: 0 }, { prompt: "Edit", duration: "4" }]) {
    const result = await voice("agent/plan", data, bindings);
    assert.equal(result.status, 400);
    assert.equal(typeof (await result.json()).error, "string");
  }
});

test("VideoAgent fixtures are deterministic for both modes without a video backend or AI", async () => {
  const bindings = { ...env, LOCAL_FIXTURES: "true", DRAFT_PROVIDER: "fixtures" };
  const scenes = [{ number: 1, start: 1, end: 4, duration: 3 }];
  for (const mode of ["edit", "understand"]) {
    const data = { prompt: "Highlight the opener", mode, scenes, transcript: "Welcome to Example." };
    const result = await voice("agent/plan", data, bindings);
    assert.equal(result.status, 200);
    const plan = await result.json();
    assert.deepEqual(await (await voice("agent/plan", data, bindings)).json(), plan);
    assert.equal(plan.mode, mode);
    assert.deepEqual(plan.explicitIntents, [data.prompt]);
    assert.ok(plan.implicitIntents.length);
    if (mode === "edit") assert.deepEqual(plan.timeline, { clips: [{ start: 1, end: 4 }], captions: [] });
    else {
      assert.match(plan.answer, /Welcome to Example/);
      assert.deepEqual(plan.highlights, [{ start: 1, end: 4, text: "First detected shot" }]);
    }
  }
  const empty = await voice("agent/plan", { prompt: "Edit" }, bindings);
  assert.deepEqual((await empty.json()).timeline, { clips: [], captions: [] });
});

test("VideoAgent grounds both AI modes in supplied context and sanitizes output", async () => {
  for (const mode of ["edit", "understand"]) {
    const summary = { explicitIntents: ["Keep the hook", null], implicitIntents: ["Tighten pacing"], summary: "An opening hook." };
    const raw = mode === "edit" ? { ...summary, timeline: {
      clips: [{ start: -1, end: 5, speed: 4, volume: -1 }, { start: 2, end: 1 }],
      captions: [{ start: 0, end: 5, text: " Hook ", kind: "add_text" }],
    } } : { ...summary, answer: "The transcript is an introduction.",
      highlights: [{ start: -1, end: 5, text: " Intro " }, { start: 2, end: 1, text: "Invalid" }] };
    const bindings = { ...env, AI: { run: async (model, input) => {
      assert.equal(model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
      assert.match(input.messages[0].content, new RegExp(mode));
      assert.deepEqual(JSON.parse(input.messages[1].content), {
        prompt: "Keep the hook", duration: 4, scenes: [{ number: 1, start: 1, end: 4, duration: 3 }],
        productName: "Example", pitch: "A tool", transcript: "Welcome.",
      });
      return { response: JSON.stringify(raw) };
    } } };
    const result = await voice("agent/plan", {
      prompt: " Keep the hook ", mode, duration: 4, scenes: [{ number: 1, start: 1, end: 4, duration: 15 }, { start: 2, end: 1 }],
      transcript: "Welcome.", productName: "Example", pitch: "A tool",
    }, bindings);
    assert.equal(result.status, 200);
    const plan = await result.json();
    assert.equal(plan.mode, mode);
    assert.deepEqual(plan.explicitIntents, ["Keep the hook"]);
    if (mode === "edit") assert.deepEqual(plan.timeline, {
      clips: [{ start: 0, end: 4, speed: 2, volume: 0 }],
      captions: [{ start: 0, end: 2, text: "Hook", kind: "add_text" }],
    });
    else {
      assert.equal(plan.answer, raw.answer);
      assert.deepEqual(plan.highlights, [{ start: 0, end: 4, text: "Intro" }]);
    }
  }
});

test("VideoAgent returns 502 for invalid plan JSON, missing fields and unavailable AI", async () => {
  for (const bindings of [env, ...["no JSON", '{"summary":"No timeline"}'].map((response) =>
    ({ ...env, AI: { run: async () => ({ response }) } }))]) {
    const result = await voice("agent/plan", { prompt: "Edit" }, bindings);
    assert.equal(result.status, 502);
    assert.match((await result.json()).error, /could not generate a valid VideoAgent plan/);
  }
});

test("timeline sanitization bounds the clip and caption counts and handles invalid input", () => {
  const timeline = sanitizeVideoTimeline({
    clips: Array.from({ length: 35 }, () => ({ start: 0, end: 5, speed: 0.1, volume: 10 })),
    captions: Array.from({ length: 51 }, () => ({ start: 0, end: 7, text: "Caption" })),
  }, 3);
  assert.equal(timeline.clips.length, 32);
  assert.deepEqual(timeline.clips[0], { start: 0, end: 3, speed: 0.5, volume: 2 });
  assert.equal(timeline.captions.length, 50);
  assert.deepEqual(timeline.captions[0], { start: 0, end: 7, text: "Caption" });
  assert.equal(timelineDuration(timeline), 192);
  assert.deepEqual(sanitizeVideoTimeline(null, 5), { clips: [], captions: [] });
  assert.deepEqual(sanitizeVideoTimeline({ clips: [{ start: "0", end: 5 }] }, 5), { clips: [], captions: [] });
  assert.equal(timelineDuration({ clips: [], captions: [] }), 0);
});
