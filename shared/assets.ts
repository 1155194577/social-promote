export const assetCategories = ["video", "model3d", "image", "other"] as const;
export type AssetCategory = typeof assetCategories[number];
export const maxAssetBytes = 10 * 1024 * 1024;

const types = new Map([
  ["mp4", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"],
  ["glb", "model/gltf-binary"], ["gltf", "model/gltf+json"], ["stl", "model/stl"],
  ["usdz", "model/vnd.usdz+zip"], ["obj", "model/obj"], ["fbx", "application/octet-stream"],
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["webp", "image/webp"], ["gif", "image/gif"],
]);
const previewTypes = new Set([...types.values()].filter((mime) => /^(video|image)\//.test(mime)));

export function describeAsset(name: string, type: string): { category: AssetCategory; mimeType: string; fileExt: string } {
  const fileExt = name.match(/\.([a-z\d]{1,16})$/i)?.[1].toLowerCase() ?? "";
  const mime = type.toLowerCase().split(";")[0].trim();
  const normalized = types.get(fileExt) ?? mime;
  const category = normalized.startsWith("video/") ? "video" : normalized.startsWith("image/") ? "image"
    : normalized.startsWith("model/") || fileExt === "fbx" ? "model3d" : "other";
  return { category, mimeType: /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(normalized) ? normalized : "application/octet-stream", fileExt };
}

export const canPreviewAsset = (mime: string) => previewTypes.has(mime);
export const assetSizeError = (size: number) => size === 0 ? "Choose a non-empty file." : size > maxAssetBytes ? "Choose a file up to 10 MB." : "";

export interface Asset {
  id: string;
  campaign_id: string | null;
  name: string;
  category: AssetCategory;
  mime_type: string;
  file_ext: string;
  size_bytes: number;
  url: string;
  created_at: string;
}
