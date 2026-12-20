export const aspectRatios = {
  "9:16": [720, 1280],
  "16:9": [1280, 720],
  "1:1": [960, 960],
} as const;
export const assetKinds = ["sample", "glb", "gltf", "stl", "usdz", "image"] as const;
export const lightingNames = {
  "apple-softbox": "Apple Studio Softbox",
  "sweeping-rim": "Sweeping Rim Light",
  "golden-hour": "Golden Hour Sun Arc",
  "cyberpunk-neon": "Cyberpunk Neon",
  chiaroscuro: "Dramatic Chiaroscuro",
} as const;
export const videoTypes = ["video/webm", "video/mp4"] as const;
export const maxVideoBytes = 6 * 1024 * 1024;
export type AssetKind = typeof assetKinds[number];
export type AspectRatio = keyof typeof aspectRatios;
export type LightingPreset = keyof typeof lightingNames;
export type VideoType = typeof videoTypes[number];
export interface StudioAsset {
  id: string;
  campaign_id: string | null;
  title: string;
  cta: string;
  asset_kind: AssetKind;
  aspect_ratio: AspectRatio;
  lighting_preset: LightingPreset;
  mime_type: VideoType;
  duration_ms: number;
  created_at: string;
  shareUrl: string;
}
