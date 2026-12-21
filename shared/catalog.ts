import type { Asset } from "./assets.ts";

export const platforms = {
  x: { name: "X", strategy: "Conversational and direct, with a strong first line", max: 280 },
  linkedin: { name: "LinkedIn", strategy: "Lead with a professional insight and invite discussion", max: 1800 },
  threads: { name: "Threads", strategy: "A casual opening that starts a conversation", max: 500 },
  instagram: { name: "Instagram", strategy: "A visual-first caption with a clear call to action", max: 1400 },
  facebook: { name: "Facebook", strategy: "A friendly, community-oriented post", max: 1600 },
  youtube: { name: "YouTube", strategy: "A searchable video title and a video description", max: 1800 },
  tiktok: { name: "TikTok", strategy: "A short on-screen hook and a video caption", max: 1000 },
  reddit: { name: "Reddit", strategy: "A descriptive title and a transparent, feedback-first post", max: 2000 },
  discord: { name: "Discord", strategy: "A succinct community announcement", max: 1600 },
  xiaohongshu: { name: "Xiaohongshu", strategy: "Write an idiomatic Simplified Chinese Xiaohongshu note", max: 1200 },
  wechat: { name: "WeChat", strategy: "Write an idiomatic Simplified Chinese WeChat share", max: 1000 },
  whatsapp: { name: "WhatsApp", strategy: "A short personal message for an opt-in audience", max: 700 },
  carousell: { name: "Carousell", strategy: "A clear marketplace listing title and concise description highlighting key features, use cases, and a call to action", max: 1600 },
  telegram: { name: "Telegram", strategy: "A concise channel announcement with a clear link and call to action", max: 1200 },
  substack: { name: "Substack", strategy: "A compelling newsletter subject and opening, followed by useful context and a clear invitation to subscribe or reply", max: 2000 },
  xing: { name: "XING", strategy: "A German-language professional post with a concrete takeaway for the DACH audience", max: 1200, regionalOnly: true },
  kleinanzeigen: { name: "Kleinanzeigen", strategy: "A factual listing for Germany with a clear title and offer details; mention price in euros, location, or pickup only if supplied", max: 1600, regionalOnly: true },
  willhaben: { name: "willhaben", strategy: "A concise listing for Austria in local German; mention price in euros, location, or pickup only if supplied", max: 1600, regionalOnly: true },
  ricardo: { name: "Ricardo", strategy: "A Swiss German-language marketplace listing with a specific title and clear product details; avoid invented prices or auction terms", max: 1600, regionalOnly: true },
  tutti: { name: "tutti.ch", strategy: "A Swiss classifieds listing with a clear title; mention price in CHF, location, or pickup only if supplied", max: 1600, regionalOnly: true },
  vk: { name: "VK", strategy: "A community post with a practical hook and a discussion prompt appropriate to the local group", max: 1600, regionalOnly: true },
  olx_kz: { name: "OLX.kz", strategy: "A clear Kazakhstan classifieds listing in Kazakh or Russian as appropriate; use tenge for any supplied local price", max: 1600, regionalOnly: true },
  olx_uz: { name: "OLX.uz", strategy: "A clear Uzbekistan classifieds listing in Uzbek or Russian as appropriate; use Uzbek soʻm for any supplied local price", max: 1600, regionalOnly: true },
  kaspi: { name: "Kaspi.kz", strategy: "A Kazakhstan marketplace product-card draft with a searchable title, verified specifications, and no invented pricing or delivery promises", max: 1600, regionalOnly: true },
  uzum: { name: "Uzum", strategy: "An Uzbekistan marketplace product-card draft with a searchable Uzbek title and factual benefits and specifications", max: 1600, regionalOnly: true },
  "2gis": { name: "2GIS", strategy: "A short local-business directory description using only verified services and location details, with no invented hours or contact information", max: 1000, regionalOnly: true },
  other: { name: "Other", strategy: "A tailored post for a custom or regional social platform", max: 1600 },
} as const;

export type Platform = keyof typeof platforms;
export const platformIds = Object.keys(platforms) as Platform[];
export const copyPlatformIds = platformIds.filter((platform) => platform !== "other");
export const defaultPlatformIds = copyPlatformIds.filter((platform) => !("regionalOnly" in platforms[platform]));

export function campaignPlatformIds(regionPlatforms?: readonly Platform[], savedPlatforms: readonly Platform[] = []): readonly Platform[] {
  return regionPlatforms ?? [...defaultPlatformIds, ...copyPlatformIds.filter((id) => "regionalOnly" in platforms[id] && savedPlatforms.includes(id))];
}

export function campaignCustomPlatform(channels: readonly Platform[], customPlatform = ""): string {
  const name = customPlatform.trim();
  const key = name.toLowerCase();
  return channels.some((id) => id === key || platforms[id].name.toLowerCase() === key) ? "" : name;
}

export const plans = {
  beta: { name: "Free Beta", generation: 50, publishing: 50 },
  starter: { name: "Starter", generation: 100, publishing: 100 },
  pro: { name: "Pro", generation: 400, publishing: 500 },
  growth: { name: "Growth", generation: 1500, publishing: 2500 },
} as const;

export type Plan = keyof typeof plans;
export interface Draft {
  id: string;
  platform: Platform;
  hook: string;
  body: string;
  hashtags: string[];
  trackedUrl: string;
  copy: string;
  assetId?: string | null;
  asset?: Asset | null;
  alternate?: Draft;
}
export interface Campaign {
  id: string;
  title: string;
  url: string;
  posts: Draft[];
}
