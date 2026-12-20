import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { assetCategories, assetSizeError, canPreviewAsset, describeAsset, maxAssetBytes, type Asset } from "../shared/assets.ts";
import { HttpError, site, str, token, type App, type Ctx } from "./core.ts";

export type AssetRow = Omit<Asset, "url"> & { share_code: string };
export const assetFields = "id, campaign_id, name, category, mime_type, file_ext, size_bytes, share_code, created_at";
export const withAssetUrl = ({ share_code, ...row }: AssetRow, origin: string): Asset =>
  ({ ...row, url: `${origin}/api/public/assets/${share_code}` });
const partSize = 256 * 1024;
const partsQuery = "SELECT bytes FROM asset_parts WHERE asset_id = ? AND part BETWEEN ? AND ? ORDER BY part";

export const assets = new Hono<App>();
export const publicAssets = new Hono<App>();

export function findAsset(db: D1Database, id: string, owner: string) {
  return db.prepare(`SELECT ${assetFields} FROM assets WHERE id = ? AND user_id = ?`).bind(id, owner).first<AssetRow>();
}

export async function requireAsset(db: D1Database, value: unknown, owner: string) {
  if (value === null) return null;
  const asset = await findAsset(db, str(value, 100, "asset ID"), owner);
  if (!asset) throw new HttpError(404, "Asset not found.");
  return asset;
}

assets.get("/", async (c) => {
  const category = c.req.query("category");
  const campaignId = c.req.query("campaignId");
  if (category !== undefined && !assetCategories.some((value) => value === category)) throw new HttpError(400, "Choose a valid asset category.");
  const { results } = await c.env.DB.prepare(`SELECT ${assetFields} FROM assets WHERE user_id = ?${category ? " AND category = ?" : ""}${campaignId ? " AND campaign_id = ?" : ""} ORDER BY created_at DESC, rowid DESC`)
    .bind(c.get("user").id, ...(category ? [category] : []), ...(campaignId ? [campaignId] : [])).all<AssetRow>();
  return c.json({ assets: results.map((row) => withAssetUrl(row, site(c))) });
});

assets.post("/", bodyLimit({
  maxSize: maxAssetBytes + 64 * 1024,
  onError: () => { throw new HttpError(400, "Choose a file up to 10 MB."); },
}), async (c) => {
  if (!c.req.header("Content-Type")?.toLowerCase().startsWith("multipart/form-data;")) throw new HttpError(400, "Send a multipart file upload.");
  const data = await c.req.formData().catch(() => null);
  const file = data?.get("file");
  if (!data || !(file instanceof File)) throw new HttpError(400, "Choose a file to upload.");
  const sizeError = assetSizeError(file.size);
  if (sizeError) throw new HttpError(400, sizeError);
  const name = str(data.get("name") ?? undefined, 200, "asset name", true) || file.name.trim().slice(0, 200) || "Untitled asset";
  const campaignId = str(data.get("campaignId") ?? undefined, 100, "campaign ID", true) || null;
  const db = c.env.DB;
  const owner = c.get("user").id;
  if (campaignId && !await db.prepare("SELECT id FROM campaigns WHERE id = ? AND user_id = ?").bind(campaignId, owner).first()) {
    throw new HttpError(404, "Campaign not found.");
  }
  const { category, mimeType, fileExt } = describeAsset(file.name, file.type);
  const id = crypto.randomUUID();
  const insertPart = db.prepare("INSERT INTO asset_parts (asset_id, part, bytes) VALUES (?, ?, ?)");
  const parts = [];
  for (let offset = 0; offset < file.size; offset += partSize) {
    parts.push(insertPart.bind(id, offset / partSize, await file.slice(offset, offset + partSize).arrayBuffer()));
  }
  const [result] = await db.batch<AssetRow>([
    db.prepare(`INSERT INTO assets (id, user_id, campaign_id, name, category, mime_type, file_ext, size_bytes, share_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${assetFields}`).bind(id, owner, campaignId, name, category, mimeType, fileExt, file.size, token(18)),
    ...parts,
  ]);
  return c.json({ asset: withAssetUrl(result.results[0], site(c)) }, 201);
});

async function* readParts(db: D1Database, id: string, start: number, end: number) {
  const last = Math.floor(end / partSize);
  for (let part = Math.floor(start / partSize); part <= last;) {
    const through = Math.min(last, part + 3);
    const { results } = await db.prepare(partsQuery).bind(id, part, through).all<{ bytes: number[] }>();
    if (results.length !== through - part + 1) throw new Error("Missing asset data.");
    for (const { bytes } of results) {
      const offset = part++ * partSize;
      yield Uint8Array.from(bytes).subarray(Math.max(0, start - offset), end - offset + 1);
    }
  }
}

export async function loadAssetBytes(db: D1Database, assetId: string) {
  const asset = await db.prepare("SELECT size_bytes FROM assets WHERE id = ?").bind(assetId).first<{ size_bytes: number }>();
  if (!asset) throw new HttpError(404, "Asset not found.");
  const bytes = new Uint8Array(asset.size_bytes);
  let offset = 0;
  for await (const part of readParts(db, assetId, 0, bytes.length - 1)) {
    bytes.set(part, offset);
    offset += part.length;
  }
  if (offset !== bytes.length) throw new Error("Incomplete asset data.");
  return bytes;
}

function serveAsset(c: Ctx, asset: AssetRow) {
  const size = asset.size_bytes;
  const range = c.req.header("Range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = match ? (match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))) : 0;
  const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  const headers = new Headers({
    "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  });
  const media = asset.category === "video" || asset.category === "image";
  if (!media) headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  if (range && (!match || start > end)) {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const inline = media && canPreviewAsset(asset.mime_type) && c.req.query("download") !== "1";
  headers.set("Content-Type", inline ? asset.mime_type : "application/octet-stream");
  if (!inline) {
    const filename = asset.file_ext && !asset.name.toLowerCase().endsWith(`.${asset.file_ext}`) ? `${asset.name}.${asset.file_ext}` : asset.name;
    headers.set("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(filename))).replace(/['()*]/g, (ch) => "%" + ch.charCodeAt(0).toString(16)));
  }
  headers.set("Content-Length", String(end - start + 1));
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  const parts = readParts(c.env.DB, asset.id, start, end);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = await parts.next();
      if (part.done) controller.close();
      else controller.enqueue(part.value);
    },
    async cancel() { await parts.return(undefined); },
  }, { highWaterMark: 0 });
  if (c.req.method === "HEAD") return new Response(null, { headers, status: range ? 206 : 200 });
  if (typeof FixedLengthStream === "undefined") return new Response(stream, { headers, status: range ? 206 : 200 });
  const fixed = new FixedLengthStream(end - start + 1);
  void stream.pipeTo(fixed.writable).catch(() => {});
  return new Response(fixed.readable, { headers, status: range ? 206 : 200 });
}

assets.get("/:id/file", async (c) => {
  const asset = await findAsset(c.env.DB, c.req.param("id"), c.get("user").id);
  if (!asset) throw new HttpError(404, "Asset not found.");
  return serveAsset(c, asset);
});

assets.delete("/:id", async (c) => {
  const result = await c.env.DB.prepare("DELETE FROM assets WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  if (!result.meta.changes) throw new HttpError(404, "Asset not found.");
  return c.json({ ok: true });
});

publicAssets.get("/:code", async (c) => {
  const asset = await c.env.DB.prepare(`SELECT ${assetFields} FROM assets WHERE share_code = ?`).bind(c.req.param("code")).first<AssetRow>();
  if (!asset) throw new HttpError(404, "Asset not found.");
  return serveAsset(c, asset);
});
