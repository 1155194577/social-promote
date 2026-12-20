import { Hono } from "hono";
import { copyLimit, titleLimit, videoPresets, type VideoPreset, type VideoProject } from "../shared/video";
import { charge, HttpError, json, str, usageFailure, type App } from "./core";

export const videos = new Hono<App>();

function displayUrlPart(value: string) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

videos.post("/", async (c) => {
  const data = await json(c);
  const { preset } = data;
  if (typeof preset !== "string" || !Object.hasOwn(videoPresets, preset)) {
    throw new HttpError(400, "Choose a video aspect ratio.");
  }
  const name = str(data.name, titleLimit, "product name", true);
  const pitch = str(data.pitch, copyLimit, "product pitch", true);
  const value = str(data.url, 2048, "product URL", true);
  let hostname = "";
  let destination = "";
  let href: string | undefined;
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) throw new Error();
      hostname = url.hostname.replace(/^www\./, "");
      destination = url.host + (url.pathname === "/" ? "" : displayUrlPart(url.pathname)) + displayUrlPart(url.search) + displayUrlPart(url.hash);
      href = url.href;
    } catch {
      throw new HttpError(400, "Enter a public HTTPS product URL.");
    }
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
