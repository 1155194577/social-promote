import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { comfyMediaTypes } from "../shared/comfy-media.ts";
import { imageTo3dLimit, imageTo3dTypes } from "../shared/image-to-3d.ts";
import { comfyKeys, authenticateComfyKey } from "./api-keys.ts";
import { comfyOpenapi } from "./comfyui-openapi.ts";
import { HttpError, json, now, site, str, type App, type Ctx, type Env } from "./core.ts";

export const comfyApiPath = "/api/comfyui";
export const comfyOpenapiPath = comfyApiPath + "/openapi.json";
const jobPattern = /^fc-[A-Z0-9]+\.\d{10}\.[a-f0-9]{64}$/;
const media = new Set<string>(comfyMediaTypes);

function backend(env: Env) {
  try {
    if (!env.COMFY_MODAL_URL || !env.COMFY_MODAL_TOKEN) return null;
    const url = new URL(env.COMFY_MODAL_URL);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { url: url.href.replace(/\/+$/, ""), token: env.COMFY_MODAL_TOKEN };
  } catch {
    return null;
  }
}

async function rateLimit(c: Ctx, action: "run" | "install") {
  const period = action === "run" ? 60 : 3600;
  const limit = action === "run" ? 3 : 2;
  const result = await c.env.DB.prepare(`INSERT INTO comfyui_rate_limits (user_id, action, window_id, count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT (user_id, action) DO UPDATE SET
      count = CASE WHEN comfyui_rate_limits.window_id = excluded.window_id THEN comfyui_rate_limits.count + 1 ELSE 1 END,
      window_id = excluded.window_id
    WHERE comfyui_rate_limits.window_id < excluded.window_id
      OR (comfyui_rate_limits.window_id = excluded.window_id AND comfyui_rate_limits.count < ?)
    RETURNING count`).bind(c.get("user").id, action, Math.floor(now() / period), limit).first();
  if (!result) {
    c.header("Retry-After", String(period - now() % period));
    throw new HttpError(429, `Too many ${action === "run" ? "workflow submissions" : "install requests"}. Try again later.`);
  }
}

async function proxy(c: Ctx, path: string, body?: unknown, action?: "run" | "install", output = false, contentType = "application/json") {
  const service = backend(c.env);
  if (!service) throw new HttpError(503, "ComfyUI is not configured for this deployment.");
  if (action) await rateLimit(c, action);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("social-promote-comfy:" + c.get("user").id));
  const owner = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const range = output ? c.req.header("Range") : undefined;
  const response = await fetch(service.url + path, {
    method: c.req.method, redirect: "manual", signal: AbortSignal.timeout(output ? 120_000 : 30_000),
    headers: {
      Authorization: `Bearer ${service.token}`,
      "X-Comfy-Owner": owner,
      ...(range ? { Range: range } : {}),
      ...(body === undefined ? {} : { "Content-Type": contentType }),
    },
    body: body instanceof ArrayBuffer ? body : JSON.stringify(body),
  }).catch(() => null);
  const status = response?.status;
  const type = response?.headers.get("Content-Type")?.split(";")[0] ?? "";
  if (!response || !status || ![200, 202, 206, 400, 404, 413, 416, 429].includes(status)
      || (output && response.ok ? !media.has(type) : type !== "application/json")) {
    await response?.body?.cancel().catch(() => {});
    throw new HttpError(502, "ComfyUI is unavailable or returned an unexpected response.");
  }
  c.header("Content-Type", type);
  if (output) {
    if (response.ok) c.header("Content-Disposition", "attachment");
    for (const name of ["Accept-Ranges", "Content-Range", "Content-Length"]) {
      const value = response.headers.get(name);
      if (value !== null) c.header(name, value);
    }
  }
  const code = response.status as 200 | 202 | 206 | 400 | 404 | 413 | 416 | 429;
  return response.body ? c.body(response.body, code) : c.body(null, code);
}

function checkedJob(value: string) {
  if (value.length > 180 || !jobPattern.test(value)) throw new HttpError(404, "Job not found.");
  return value;
}

const jobs = new Hono<App>();
jobs.post("/jobs", async (c) => {
  const { kind, workflow } = await json(c, 256 * 1024);
  if ((kind !== "image" && kind !== "video" && kind !== "3d") || !workflow || typeof workflow !== "object" || Array.isArray(workflow)
    || !Object.keys(workflow).length || Object.keys(workflow).length > 100) {
    throw new HttpError(400, "Choose image, video, or 3D and provide a ComfyUI API-format workflow with 1–100 nodes.");
  }
  return proxy(c, "/jobs", { kind, workflow }, "run");
});
jobs.get("/jobs/:job", (c) => proxy(c, "/jobs/" + checkedJob(c.req.param("job"))));
jobs.get("/jobs/:job/outputs/:index", (c) => {
  const index = c.req.param("index");
  if (!/^[0-7]$/.test(index)) throw new HttpError(404, "Output not found.");
  return proxy(c, `/jobs/${checkedJob(c.req.param("job"))}/outputs/${index}`, undefined, undefined, true);
});
jobs.get("/models", (c) => proxy(c, "/models"));
jobs.get("/nodes", (c) => proxy(c, "/nodes"));
jobs.get("/catalog", (c) => proxy(c, "/catalog"));
jobs.post("/models/install", async (c) => {
  const data = await json(c, 4096);
  if (Object.keys(data).length === 1 && Object.hasOwn(data, "id")) {
    return proxy(c, "/models/install", { id: str(data.id, 80, "catalog model ID") }, "install");
  }
  if (Object.keys(data).length === 2 && Object.hasOwn(data, "url") && Object.hasOwn(data, "folder")) {
    const url = str(data.url, 2048, "Hugging Face URL");
    const folder = str(data.folder, 40, "model folder");
    return proxy(c, "/models/install", { url, folder }, "install");
  }
  throw new HttpError(400, "Specify a catalog model ID or a Hugging Face URL and model folder.");
});
jobs.post("/nodes/install", async (c) => {
  const id = str((await json(c, 2048)).id, 80, "custom node pack ID");
  return proxy(c, "/nodes/install", { id }, "install");
});

export const comfyAgent = new Hono<App>();
comfyAgent.get("/openapi.json", (c) => c.json(comfyOpenapi(site(c))));
comfyAgent.use("*", authenticateComfyKey);
comfyAgent.route("/", jobs);

export const comfyStudio = new Hono<App>();
comfyStudio.get("/backend", (c) => c.json({ configured: Boolean(backend(c.env)) }));
comfyStudio.post("/jobs/image-to-3d", bodyLimit({ maxSize: imageTo3dLimit, onError: () => {
  throw new HttpError(413, "Choose an image of 4 MiB or less.");
} }), async (c) => {
  const type = c.req.header("Content-Type")?.toLowerCase();
  if (!type || !imageTo3dTypes.has(type)) throw new HttpError(415, "Choose one PNG, JPEG, or WebP image.");
  const image = await c.req.arrayBuffer();
  if (image.byteLength === 0) throw new HttpError(400, "Choose a non-empty image.");
  return proxy(c, "/jobs/image-to-3d", image, "run", false, type);
});
comfyStudio.route("/keys", comfyKeys);
comfyStudio.route("/", jobs);
