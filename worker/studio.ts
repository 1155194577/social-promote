import { Hono } from "hono";
import { aspectRatios, assetKinds, lightingNames, maxVideoBytes, videoTypes, type StudioAsset } from "../shared/studio.ts";
import { charge, HttpError, int, json, site, str, summary, token, usageFailure, useDraftFixtures, type App } from "./core.ts";

type AssetRow = Omit<StudioAsset, "shareUrl"> & { share_code: string };
const withShare = ({ share_code, ...row }: AssetRow, origin: string): StudioAsset =>
  ({ ...row, shareUrl: `${origin}/studio?asset=${share_code}` });
const fields = "id, campaign_id, title, cta, asset_kind, aspect_ratio, lighting_preset, mime_type, duration_ms, share_code, created_at";
const partSize = 256 * 1024;
const maxBase64 = Math.ceil(maxVideoBytes / 3) * 4;

export const studio = new Hono<App>();
export const sharedStudio = new Hono<App>();

studio.get("/assets", async (c) => {
  const user = c.get("user");
  const campaignId = c.req.query("campaignId");
  const stmt = campaignId
    ? c.env.DB.prepare(`SELECT ${fields} FROM studio_assets WHERE user_id = ? AND campaign_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 40`).bind(user.id, campaignId)
    : c.env.DB.prepare(`SELECT ${fields} FROM studio_assets WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 40`).bind(user.id);
  return c.json({ assets: (await stmt.all<AssetRow>()).results.map((row) => withShare(row, site(c))) });
});

studio.post("/delight", async (c) => {
  const { image } = await json(c, 192 * 1024);
  if (typeof image !== "string" || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    throw new HttpError(400, "Send a JPEG preview of the model's color textures.");
  }
  if (useDraftFixtures(c.env)) return c.json({ strength: .75, ai: false, charged: false });
  if (c.env.RUNTIME === "vercel" || !c.env.AI) return c.json({ strength: .55, ai: false, charged: false });
  const db = c.env.DB, user = c.get("user");
  const account = await summary(db, user);
  if (account.usage.generation.used >= account.usage.generation.limit || (account.plan === "beta" && account.credits === 0)) {
    return c.json({ strength: .55, ai: false, charged: false });
  }
  await charge(db, user.id, "generation", crypto.randomUUID()).run().catch(usageFailure);
  const result = await c.env.AI.run("@cf/moondream/moondream3.1-9B-A2B", {
    task: "query", image, reasoning: false, max_tokens: 20, temperature: 0,
    question: "This image shows one or more UV color texture maps from a 3D product scan. How much evidence is there of baked cast shadows or uneven illumination within the surfaces? Ignore solid backgrounds, text, borders between UV islands, and intentionally dark materials. Reply with a single digit: 0 (none), 1 (mild), 2 (clear), or 3 (strong).",
  }).catch(() => null);
  const answer = (result as { answer?: unknown } | null)?.answer;
  if (typeof answer !== "string" || !/^[0-3]\.?$/.test(answer.trim())) return c.json({ strength: .55, ai: false, charged: true });
  return c.json({ strength: [0, .4, .7, 1][parseInt(answer, 10)], ai: true, charged: true });
});

studio.post("/exports", async (c) => {
  const data = await json(c, maxBase64 + 4096);
  const db = c.env.DB;
  const user = c.get("user");
  const title = str(data.title, 100, "product title");
  const cta = str(data.cta, 80, "call to action", true);
  const campaignId = str(data.campaignId, 64, "campaign ID", true) || null;
  const { assetKind, aspectRatio, lightingPreset, mimeType, video } = data;
  const duration = int(data.durationMs, 1000, 15000, "Duration in milliseconds");
  if (!assetKinds.some((value) => value === assetKind)) throw new HttpError(400, "Choose a valid asset type.");
  if (typeof aspectRatio !== "string" || !Object.hasOwn(aspectRatios, aspectRatio)) throw new HttpError(400, "Choose a valid aspect ratio.");
  if (typeof lightingPreset !== "string" || !Object.hasOwn(lightingNames, lightingPreset)) throw new HttpError(400, "Choose a valid lighting preset.");
  if (!videoTypes.some((value) => value === mimeType)) throw new HttpError(400, "Send a WebM or MP4 video.");
  if (campaignId && !await db.prepare("SELECT id FROM campaigns WHERE id = ? AND user_id = ?").bind(campaignId, user.id).first()) {
    throw new HttpError(404, "Campaign not found.");
  }
  const account = await summary(db, user);
  if (account.usage.generation.used >= account.usage.generation.limit) throw new HttpError(429, "You reached your monthly plan quota.");
  if (account.plan === "beta" && account.credits === 0) throw new HttpError(402, "You are out of beta credits.");

  let binary: string;
  try {
    if (typeof video !== "string" || video.length > maxBase64) throw new Error();
    binary = atob(video);
    if (binary.length < 12 || binary.length > maxVideoBytes) throw new Error();
    if (mimeType === "video/webm" ? !binary.startsWith("\x1a\x45\xdf\xa3") : binary.slice(4, 8) !== "ftyp") throw new Error();
  } catch { throw new HttpError(400, "Send a valid WebM or MP4 video up to 6 MB."); }

  const id = crypto.randomUUID();
  const insertPart = db.prepare("INSERT INTO studio_video_parts (asset_id, part, bytes) VALUES (?, ?, ?)");
  const parts = [];
  for (let offset = 0; offset < binary.length; offset += partSize) {
    parts.push(insertPart.bind(id, offset / partSize, Uint8Array.from(binary.slice(offset, offset + partSize), (ch) => ch.charCodeAt(0)).buffer));
  }
  const [, result] = await db.batch<AssetRow>([
    charge(db, user.id, "generation", id),
    db.prepare(`INSERT INTO studio_assets (id, user_id, campaign_id, title, cta, asset_kind, aspect_ratio, lighting_preset, mime_type, duration_ms, share_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${fields}`)
      .bind(id, user.id, campaignId, title, cta, assetKind, aspectRatio, lightingPreset, mimeType, duration, token(18)),
    ...parts,
  ]).catch(usageFailure);
  return c.json({ asset: withShare(result.results[0], site(c)) }, 201);
});

studio.delete("/assets/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM studio_assets WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  return c.json({ ok: true });
});

sharedStudio.get("/:code", async (c) => {
  const row = await c.env.DB.prepare("SELECT title, cta, aspect_ratio FROM studio_assets WHERE share_code = ?")
    .bind(c.req.param("code")).first<Pick<StudioAsset, "title" | "cta" | "aspect_ratio">>();
  if (!row) throw new HttpError(404, "This video is no longer available.");
  return c.json({ asset: row });
});

sharedStudio.get("/:code/video", async (c) => {
  const db = c.env.DB;
  const row = await db.prepare(`SELECT id, mime_type, (SELECT SUM(length(bytes)) FROM studio_video_parts WHERE asset_id = studio_assets.id) AS size
    FROM studio_assets WHERE share_code = ?`).bind(c.req.param("code")).first<{ id: string; mime_type: string; size: number }>();
  if (!row?.size) throw new HttpError(404, "This video is no longer available.");
  const { size } = row;
  const range = c.req.header("Range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = match ? (match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))) : 0;
  const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  const videoHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (range && (!match || start > end)) return new Response(null, { status: 416, headers: { ...videoHeaders, "Content-Range": `bytes */${size}` } });
  const firstPart = Math.floor(start / partSize);
  const { results } = await db.prepare("SELECT bytes FROM studio_video_parts WHERE asset_id = ? AND part BETWEEN ? AND ? ORDER BY part")
    .bind(row.id, firstPart, Math.floor(end / partSize)).all<{ bytes: number[] }>();
  if (!results.length) throw new HttpError(404, "This video is no longer available.");
  const headers = {
    ...videoHeaders,
    "Content-Type": row.mime_type,
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  };
  return new Response(new Blob(results.map(({ bytes }, i) =>
    Uint8Array.from(bytes).subarray(Math.max(0, start - (firstPart + i) * partSize), end - (firstPart + i) * partSize + 1))),
    { headers, status: range ? 206 : 200 });
});
