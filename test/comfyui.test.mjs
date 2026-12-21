import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { addNode, comfyExamples, fluxSchnellExample, inputPortNames, layoutGraph, linkInput, parseWorkflow, removeNode, unlinkInput, workflowOutputKind } from "../shared/comfy-graph.ts";
import { imageTo3dLimit } from "../shared/image-to-3d.ts";
import { hash } from "../worker/core.ts";
import { app } from "../worker/index.ts";

const base = "https://social.example";
const studio = "/api/comfyui-studio";
const agent = "/api/comfyui";
const modal = "https://modal.example";
const serviceToken = "test-only-upstream-token";
const alice = "a".repeat(43);
const bob = "b".repeat(43);
const position = "fc-ABCD.1999999999." + "0".repeat(64);

test("workflow output type is inferred from an imported save node", () => {
  assert.equal(workflowOutputKind(comfyExamples.video), "video");
  assert.equal(workflowOutputKind(comfyExamples.image), "image");
  assert.equal(workflowOutputKind(parseWorkflow(JSON.stringify(comfyExamples["3d"]))), "3d");
  assert.equal(workflowOutputKind({ ...comfyExamples.video, image: comfyExamples.image["7"] }), null);
});

test("the graph round-trips ComfyUI API JSON and edits its topology", () => {
  const original = parseWorkflow(JSON.stringify(fluxSchnellExample));
  const positions = layoutGraph(original);
  assert.ok(positions["7"].x > positions["1"].x);
  assert.throws(() => linkInput(original, ["7", 0], "1", "ckpt_name"), /cycle/);
  const next = addNode(original, "SaveImage");
  const linked = linkInput(next.graph, ["6", 0], next.id, "images");
  assert.deepEqual(parseWorkflow(JSON.stringify(linked))[next.id].inputs.images, ["6", 0]);
  const deleted = removeNode(linked, "6");
  assert.equal(deleted[next.id].inputs.images, "");
  assert.equal(deleted["7"].inputs.images, "");
  assert.throws(() => parseWorkflow(JSON.stringify({ nodes: [] })), /API Format/);
});

test("the pinned GGUF nodes can be added and wired on the graph", () => {
  let graph = {};
  const loader = addNode(graph, "UnetLoaderGGUFAdvanced");
  assert.deepEqual(loader.graph[loader.id].inputs, { unet_name: "", dequant_dtype: "default", patch_dtype: "default", patch_on_device: false });
  const sampler = addNode(loader.graph, "KSampler");
  graph = linkInput(sampler.graph, [loader.id, 0], sampler.id, "model");
  assert.deepEqual(graph[sampler.id].inputs.model, [loader.id, 0]);
  const clip = addNode(graph, "QuadrupleCLIPLoaderGGUF");
  assert.equal(clip.graph[clip.id].inputs.clip_name4, "");
});

test("unlink and delete remove optional sockets without replacing them with strings", () => {
  const graph = linkInput({ ...comfyExamples.video, ref: { class_type: "EmptyImage", inputs: {} } }, ["ref", 0], "6", "start_image");
  assert.equal(Object.hasOwn(unlinkInput(graph, "6", "start_image")["6"].inputs, "start_image"), false);
  assert.equal(Object.hasOwn(removeNode(graph, "ref")["6"].inputs, "start_image"), false);
  const disconnected = unlinkInput(graph, "6", "start_image");
  assert.deepEqual(inputPortNames(disconnected["6"]), inputPortNames(graph["6"]));
  assert.ok(inputPortNames(disconnected["6"]).includes("start_image"));
  assert.ok(inputPortNames({ class_type: "SaveImage", inputs: {} }).includes("images"));
});

test("ComfyUI scopes keys, isolates jobs through Modal, and shares limits between both clients", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const migration of ["0001_initial", "0002_provision_admin", "0005_agent_api_keys", "0011_workspace_tutorial", "0015_comfyui"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${migration}.sql`, import.meta.url), "utf8"));
  }
  for (const [id, session] of [["alice", alice], ["bob", bob]]) {
    sqlite.prepare("INSERT INTO users (id, email, password, credits) VALUES (?, ?, 'test', 0)").run(id, id + "@example.com");
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, 1999999999)").run(await hash(session), id);
  }

  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return { bind: (...args) => ({
        first: async () => stmt.get(...args) ?? null,
        all: async () => ({ results: stmt.all(...args) }),
        run: async () => ({ meta: stmt.run(...args) }),
      }) };
    },
  };
  const env = { SITE_URL: base, DB, COMFY_MODAL_URL: modal, COMFY_MODAL_TOKEN: serviceToken };
  const cookie = (value) => ({ Cookie: `__Host-promote=${value}`, Origin: base });
  const key = (value) => ({ Authorization: "Bearer " + value });
  function dispatch(path, headers, method = "GET", payload) {
    if (payload !== undefined) headers = { ...headers, "Content-Type": "application/json" };
    return app.fetch(new Request(base + path, { method, headers, body: JSON.stringify(payload) }), env);
  }

  const spec = (await (await dispatch(agent + "/openapi.json")).json());
  assert.equal(spec.openapi, "3.1.0");
  assert.deepEqual(spec.servers, [{ url: base + agent }]);
  assert.ok(spec.paths["/nodes/install"].post);
  assert.equal(spec.paths["/models/install"].post.requestBody.content["application/json"].schema.oneOf.length, 2);
  assert.ok(spec.paths["/jobs/{job}/outputs/{index}"].get.responses[200].content["model/gltf-binary"]);
  assert.equal((await dispatch(agent + "/nodes", cookie(alice))).status, 401);
  assert.equal((await dispatch(studio + "/keys", { Cookie: cookie(alice).Cookie }, "POST", { name: "Agent" })).status, 403);

  const create = async (path, session) => {
    const result = await dispatch(path, cookie(session), "POST", { name: "Agent" });
    assert.equal(result.status, 201);
    assert.equal(result.headers.get("cache-control"), "no-store");
    return result.json();
  };
  const legacy = await create("/api/api-keys", alice);
  const first = await create(studio + "/keys", alice);
  const second = await create(studio + "/keys", bob);
  assert.match(first.value, /^sp_comfy_[\w-]{43}$/);
  const stored = sqlite.prepare("SELECT token_hash, scope FROM agent_api_keys WHERE id = ?").get(first.key.id);
  assert.equal(stored.token_hash, await hash(first.value));
  assert.equal(stored.scope, "comfyui");
  assert.deepEqual(await (await dispatch(studio + "/keys", cookie(alice))).json(), { keys: [first.key] });
  assert.deepEqual(await (await dispatch("/api/api-keys", cookie(alice))).json(), { keys: [legacy.key] });
  assert.equal((await dispatch(agent + "/nodes", key(legacy.value))).status, 401);
  assert.equal((await dispatch("/api/v1/campaigns", key(first.value))).status, 401);
  assert.equal((await dispatch(studio + "/keys/" + first.key.id, cookie(bob), "DELETE")).status, 404);

  let owner, imageOwner, queued = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).origin, modal);
    assert.deepEqual(init.headers.Authorization, "Bearer " + serviceToken);
    assert.match(init.headers["X-Comfy-Owner"], /^[a-f0-9]{64}$/);
    assert.equal(init.headers.Cookie, undefined);
    assert.equal(init.redirect, "manual");
    const route = new URL(url).pathname;
    if (route === "/models/install" || route === "/nodes/install") {
      assert.deepEqual(JSON.parse(init.body), route === "/models/install"
        ? { url: "https://huggingface.co/test/test/resolve/main/test.gguf", folder: "text_encoders" }
        : { id: "gguf" });
      return Response.json({ job: position }, { status: 202 });
    }
    if (route === "/jobs") {
      owner = init.headers["X-Comfy-Owner"];
      queued++;
      assert.ok(["image", "3d"].includes(JSON.parse(init.body).kind));
      return Response.json({ job: position }, { status: 202 });
    }
    if (route === "/jobs/image-to-3d") {
      imageOwner = init.headers["X-Comfy-Owner"];
      assert.equal(init.headers["Content-Type"], "image/png");
      assert.deepEqual(new Uint8Array(init.body), new Uint8Array([137, 80, 78, 71]));
      return Response.json({ job: position }, { status: 202 });
    }
    if (owner !== init.headers["X-Comfy-Owner"]) return Response.json({ error: "Job not found." }, { status: 404 });
    if (init.headers.Range) {
      assert.equal(init.headers.Range, "bytes=0-3");
      return new Response("vide", { status: 206, headers: {
        "Content-Type": "video/mp4", "Content-Range": "bytes 0-3/10", "Accept-Ranges": "bytes", "Content-Length": "4",
      } });
    }
    return new Response("fixture PNG", { headers: { "Content-Type": "image/png", "Set-Cookie": "no" } });
  });
  const workflow = { kind: "image", workflow: { 1: { class_type: "SaveImage", inputs: {} } } };
  const model = { url: "https://huggingface.co/test/test/resolve/main/test.gguf", folder: "text_encoders" };
  assert.equal((await dispatch(agent + "/models/install", key(first.value), "POST", { ...model, id: "conflict" })).status, 400);
  assert.equal((await dispatch(agent + "/models/install", key(first.value), "POST", model)).status, 202);
  assert.equal((await dispatch(studio + "/nodes/install", cookie(alice), "POST", { id: "gguf" })).status, 202);
  assert.equal((await dispatch(agent + "/nodes/install", key(first.value), "POST", { id: "gguf" })).status, 429);
  assert.equal((await dispatch(agent + "/jobs", key(first.value), "POST", workflow)).status, 202);
  assert.equal((await dispatch(studio + "/jobs", cookie(alice), "POST", { kind: "3d", workflow: comfyExamples["3d"] })).status, 202);
  assert.equal((await dispatch(agent + "/jobs", key(first.value), "POST", workflow)).status, 202);
  const limited = await dispatch(studio + "/jobs", cookie(alice), "POST", workflow);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("Retry-After")) > 0);
  assert.equal(queued, 3);
  const output = agent + "/jobs/" + position + "/outputs/0";
  assert.equal((await dispatch(output, key(second.value))).status, 404);
  const image = await dispatch(output, key(first.value));
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("set-cookie"), null);
  assert.equal(await image.text(), "fixture PNG");
  const part = await dispatch(output, { ...key(first.value), Range: "bytes=0-3" });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("Content-Range"), "bytes 0-3/10");
  assert.equal(part.headers.get("Content-Length"), "4");
  assert.equal(await part.text(), "vide");
  const startImage = (path, headers, body = new Uint8Array([137, 80, 78, 71]), type = "image/png") => app.fetch(
    new Request(base + path + "/jobs/image-to-3d", { method: "POST", headers: { ...headers, "Content-Type": type }, body }), env,
  );
  assert.equal((await startImage(studio, { Origin: base })).status, 401);
  assert.equal((await startImage(agent, key(second.value))).status, 404);
  assert.equal((await startImage(studio, cookie(bob), undefined, "image/svg+xml")).status, 415);
  assert.equal((await startImage(studio, cookie(bob), new Uint8Array(0))).status, 400);
  assert.equal((await startImage(studio, cookie(bob), new Uint8Array(imageTo3dLimit + 1))).status, 413);
  assert.equal((await startImage(studio, cookie(alice))).status, 429);
  assert.equal(imageOwner, undefined);
  const started = await startImage(studio, cookie(bob));
  assert.equal(started.status, 202);
  assert.deepEqual(await started.json(), { job: position });
  assert.equal(imageOwner, createHash("sha256").update("social-promote-comfy:bob").digest("hex"));
  assert.equal((await dispatch(studio + "/keys/" + first.key.id, cookie(alice), "DELETE")).status, 200);
  assert.equal((await dispatch(output, key(first.value))).status, 401);
});
