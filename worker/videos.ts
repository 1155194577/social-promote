import { Hono } from "hono";
import { copyLimit, displayUrlPart, parseVideoUrl, titleLimit, videoPresets, videoUrlLimit, type VideoPreset, type VideoProject } from "../shared/video.ts";
import { charge, HttpError, json, str, usageFailure, type App, type Ctx, type Env } from "./core.ts";

export const videos = new Hono<App>();

videos.post("/", async (c) => {
  const data = await json(c);
  const { preset } = data;
  if (typeof preset !== "string" || !Object.hasOwn(videoPresets, preset)) {
    throw new HttpError(400, "Choose a video aspect ratio.");
  }
  const name = str(data.name, titleLimit, "product name", true);
  const pitch = str(data.pitch, copyLimit, "product pitch", true);
  const value = str(data.url, videoUrlLimit, "product URL", true);
  let hostname = "";
  let destination = "";
  let href: string | undefined;
  if (value) {
    const url = parseVideoUrl(value);
    if (!url) throw new HttpError(400, "Enter a public HTTPS product URL.");
    hostname = url.hostname.replace(/^www\./, "");
    destination = url.host + (url.pathname === "/" ? "" : displayUrlPart(url.pathname)) + displayUrlPart(url.search) + displayUrlPart(url.hash);
    href = url.href;
    if (destination.length > copyLimit) {
      throw new HttpError(400, `Use a product URL that displays at most ${copyLimit} characters after https:// so it fits in the video.`);
    }
  }
  if (!hostname && !pitch) throw new HttpError(400, "Enter a product URL or a pitch.");
  const product = name || hostname.slice(0, titleLimit) || "Introducing";
  const project: VideoProject = {
    preset: preset as VideoPreset,
    theme: "ultraviolet",
    scenes: [
      { title: product, copy: hostname && product !== hostname ? hostname.slice(0, copyLimit) : "" },
      { title: "Get to know it", copy: pitch || `Explore what ${product} has to offer.` },
      { title: "Take a closer look", copy: destination || "Learn more today.", href },
    ],
  };
  await charge(c.env.DB, c.get("user").id, "generation", crypto.randomUUID()).run().catch(usageFailure);
  return c.json({ project }, 201);
});

function requireVideoBackend(env: Env) {
  if (!env.VIDEO_BACKEND_URL || !env.VIDEO_BACKEND_TOKEN) {
    throw new HttpError(503, "Video processing backend is not configured.");
  }
  return { url: env.VIDEO_BACKEND_URL.replace(/\/+$/, ""), token: env.VIDEO_BACKEND_TOKEN };
}

videos.get("/backend", async (c) => {
  if (!c.env.VIDEO_BACKEND_URL || !c.env.VIDEO_BACKEND_TOKEN) return c.json({ configured: false, healthy: false });
  const { url } = requireVideoBackend(c.env);
  const response = await fetch(`${url}/health`, {
    signal: AbortSignal.timeout(5_000), redirect: "error",
  }).catch(() => null);
  const data = response?.ok ? await response.json<{ ok?: unknown; busy?: unknown; tools?: unknown }>().catch(() => null) : null;
  return c.json({ configured: true, healthy: Boolean(data?.ok), busy: Boolean(data?.busy), tools: data?.tools ?? null });
});

async function forwardVideoUpload(c: Ctx, action: "probe" | "captions" | "process") {
  const { url, token } = requireVideoBackend(c.env);
  const contentType = c.req.header("Content-Type");
  if (!contentType || !/^multipart\/form-data\s*;/i.test(contentType) || !c.req.raw.body) {
    throw new HttpError(415, "Send a multipart/form-data video upload.");
  }
  const init = {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body: c.req.raw.body,
    duplex: "half" as const,
    redirect: "error" as const,
  };
  const response = await fetch(`${url}/v1/${action}`, init).catch(() => {
    throw new HttpError(502, "Could not reach the video processing backend.");
  });
  if (!response.ok) {
    const { status } = response;
    if (status === 400 || status === 413 || status === 415 || status === 422 || status === 503) {
      const error = await response.json<{ detail?: unknown }>().catch(() => null);
      throw new HttpError(status, typeof error?.detail === "string" ? error.detail :
        status === 503 ? "The video processing backend is unavailable. Try again shortly." : "The video processing backend rejected the upload.");
    }
    if (status === 504) throw new HttpError(504, "The video processing backend timed out.");
    throw new HttpError(502, "The video processing backend could not complete the request.");
  }
  return response;
}

for (const action of ["probe", "captions"] as const) {
  videos.post(`/${action}`, async (c) => {
    const response = await forwardVideoUpload(c, action);
    const result = await response.json().catch(() => { throw new HttpError(502, "The video processing backend returned invalid JSON."); });
    return c.json(result);
  });
}

videos.post("/process", async (c) => {
  const response = await forwardVideoUpload(c, "process");
  if (!response.body || response.headers.get("Content-Type")?.split(";")[0].toLowerCase() !== "video/mp4") {
    throw new HttpError(502, "The video processing backend did not return an MP4.");
  }
  for (const name of ["Content-Type", "Content-Disposition", "X-Video-Probe"]) {
    const value = response.headers.get(name);
    if (value !== null) c.header(name, value);
  }
  return c.body(response.body);
});
