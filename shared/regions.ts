import type { Platform } from "./catalog.ts";
import type { Preferences } from "./onboarding.ts";

interface Preset {
  name: string;
  language: string;
  tone: Preferences["tone"];
  platforms: readonly [Platform, ...Platform[]];
  timezone: string;
  postingWindows: readonly string[];
  guidance: string;
  mapX: number;
  mapY: number;
}

// Equirectangular projection, with the map cropped from 85° N to 65° S.
function point(longitude: number, latitude: number) {
  return { mapX: (longitude + 180) * 2, mapY: (85 - latitude) * 2 };
}

export const regionPresets = {
  hk: {
    name: "Hong Kong", language: "Traditional Chinese (Cantonese / HK) & English", tone: "conversational",
    platforms: ["instagram", "threads", "facebook", "whatsapp", "carousell", "xiaohongshu"],
    timezone: "Asia/Hong_Kong", postingWindows: ["12:00–13:30 HKT", "18:30–21:30 HKT"],
    guidance: "Write concise Hong Kong-style copy, mixing Traditional Chinese and English naturally where appropriate.",
    ...point(114.17, 22.32),
  },
  cn: {
    name: "Mainland China", language: "Simplified Chinese", tone: "conversational",
    platforms: ["xiaohongshu", "wechat"],
    timezone: "Asia/Shanghai", postingWindows: ["12:00–13:30 CST", "20:00–22:30 CST"],
    guidance: "Use idiomatic Simplified Chinese focused on concrete use cases and community sharing.",
    ...point(104.2, 35.9),
  },
  tw: {
    name: "Taiwan", language: "Traditional Chinese (Taiwan)", tone: "playful",
    platforms: ["instagram", "threads", "facebook", "youtube", "tiktok"],
    timezone: "Asia/Taipei", postingWindows: ["12:00–13:30 TST", "19:00–22:00 TST"],
    guidance: "Use friendly Traditional Chinese tailored to Taiwan readers.",
    ...point(120.96, 23.7),
  },
  sea: {
    name: "Southeast Asia", language: "English + local hooks (SG/MY/PH/TH/ID/VN)", tone: "playful",
    platforms: ["tiktok", "instagram", "facebook", "whatsapp", "carousell"],
    timezone: "Asia/Singapore", postingWindows: ["11:30–13:30 SGT", "19:00–21:30 SGT"],
    guidance: "Use mobile-first, value-focused copy and an approachable community tone. Treat Singapore time as a reference and adjust for the audience's local time.",
    ...point(103.82, 1.35),
  },
  central_asia: {
    name: "Central Asia", language: "Russian / Kazakh / Uzbek", tone: "conversational",
    platforms: ["telegram", "vk", "olx_kz", "olx_uz", "kaspi", "uzum", "2gis", "instagram", "whatsapp", "tiktok"],
    timezone: "Asia/Almaty", postingWindows: ["12:00–14:00 ALMT", "18:30–21:30 ALMT"],
    guidance: "Use natural Russian for Russian-speaking audiences, Kazakh for Kazakh-speaking audiences in Kazakhstan, and Uzbek for Uzbek-speaking audiences in Uzbekistan. Use Telegram channels and VK communities where local group rules allow promotion. Use OLX.kz and Kaspi.kz for eligible offers in Kazakhstan, OLX.uz and Uzum in Uzbekistan, and 2GIS for verified local businesses in supported cities. Check language, channel availability, and group rules for each audience, including in Kyrgyzstan; do not assume one version fits all markets.",
    ...point(66.9, 43.3),
  },
  jp_kr: {
    name: "Japan / Korea", language: "Japanese / Korean", tone: "professional",
    platforms: ["x", "instagram", "youtube", "tiktok", "threads"],
    timezone: "Asia/Tokyo", postingWindows: ["07:30–09:00 JST/KST", "19:00–22:00 JST/KST"],
    guidance: "Use polite, detail-oriented, trust-building copy.",
    ...point(136, 36.5),
  },
  us: {
    name: "United States", language: "English (US)", tone: "bold",
    platforms: ["x", "linkedin", "instagram", "tiktok", "reddit", "youtube"],
    timezone: "America/New_York", postingWindows: ["09:00–11:00 ET", "12:00–14:00 ET", "17:00–19:00 ET"],
    guidance: "Lead with a direct hook, a clear value proposition, and a strong call to action.",
    ...point(-98.6, 39.8),
  },
  uk: {
    name: "United Kingdom", language: "English (UK)", tone: "conversational",
    platforms: ["x", "linkedin", "instagram", "tiktok", "reddit", "whatsapp"],
    timezone: "Europe/London", postingWindows: ["08:30–10:00 GMT/BST", "12:00–13:30 GMT/BST", "17:30–19:30 GMT/BST"],
    guidance: "Use British English, an understated hook, and specific benefits rather than hype.",
    ...point(-1.5, 52.5),
  },
  de: {
    name: "Germany / DACH", language: "German (Deutsch)", tone: "professional",
    platforms: ["linkedin", "xing", "kleinanzeigen", "willhaben", "ricardo", "tutti", "instagram", "whatsapp", "youtube", "x", "reddit"],
    timezone: "Europe/Berlin", postingWindows: ["08:00–10:00 CET/CEST", "12:00–13:30 CET/CEST", "18:00–20:00 CET/CEST"],
    guidance: "Write clear, respectful German with concrete details. Use XING for professional audiences, Kleinanzeigen for eligible offers in Germany, willhaben in Austria, and Ricardo or tutti.ch in Switzerland. Use Swiss Standard German (ss instead of ß) for German-speaking Switzerland. Provide an accessible Impressum or provider disclosure where required and check local rules. For cold email or direct messages, get opt-in unless a valid local exception applies; follow applicable GDPR, national unfair-competition (UWG) and e-marketing rules, and Swiss data-protection rules.",
    ...point(10.45, 51.16),
  },
  fr: {
    name: "France", language: "French (Français)", tone: "conversational",
    platforms: ["instagram", "linkedin", "tiktok", "x", "youtube", "facebook"],
    timezone: "Europe/Paris", postingWindows: ["08:30–10:00 CET/CEST", "12:00–14:00 CET/CEST", "18:00–20:30 CET/CEST"],
    guidance: "Use idiomatic French, a clear practical example, and a warm but measured call to action.",
    ...point(2.21, 46.6),
  },
  es: {
    name: "Spain", language: "Spanish (Español)", tone: "playful",
    platforms: ["instagram", "whatsapp", "tiktok", "x", "youtube", "linkedin"],
    timezone: "Europe/Madrid", postingWindows: ["10:00–12:00 CET/CEST", "14:00–16:00 CET/CEST", "19:30–22:00 CET/CEST"],
    guidance: "Use Spanish from Spain and an upbeat, shareable hook grounded in an everyday use case.",
    ...point(-3.75, 40.46),
  },
  it: {
    name: "Italy", language: "Italian (Italiano)", tone: "conversational",
    platforms: ["instagram", "whatsapp", "facebook", "tiktok", "linkedin", "youtube"],
    timezone: "Europe/Rome", postingWindows: ["09:00–11:00 CET/CEST", "13:00–15:00 CET/CEST", "19:00–21:30 CET/CEST"],
    guidance: "Use natural Italian with a relatable example, a personable voice, and a simple call to action.",
    ...point(12.57, 42.83),
  },
  nl_nordics: {
    name: "Netherlands & Nordics", language: "English / Dutch / Nordic languages", tone: "professional",
    platforms: ["linkedin", "instagram", "x", "youtube", "reddit", "whatsapp"],
    timezone: "Europe/Amsterdam", postingWindows: ["08:00–09:30 CET/CEST", "12:00–13:30 CET/CEST", "17:00–19:00 CET/CEST"],
    guidance: "Use direct, substance-first copy. Localise into Dutch or the audience's Nordic language when known; otherwise use plain English.",
    ...point(5.3, 52.1),
  },
} as const satisfies Record<string, Preset>;

export type RegionPresetId = keyof typeof regionPresets;
export const regionPresetIds = Object.keys(regionPresets) as RegionPresetId[];

export function getRegionPreset(id: unknown) {
  return typeof id === "string" && Object.hasOwn(regionPresets, id) ? regionPresets[id as RegionPresetId] : undefined;
}

export function matchRegionPreset(regions?: string): RegionPresetId | undefined {
  const match = regions?.trim().toLowerCase();
  return regionPresetIds.find((id) => id === match || regionPresets[id].name.toLowerCase() === match);
}
