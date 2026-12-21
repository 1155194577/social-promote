import { siDiscord, siFacebook, siInstagram, siReddit, siSubstack, siTelegram, siThreads, siTiktok, siWechat, siWhatsapp, siX, siXiaohongshu, siYoutube } from "simple-icons";
import type { Platform } from "../shared/catalog";

export const platformBrands = {
  x: siX,
  linkedin: { hex: "0A66C2" },
  threads: siThreads,
  instagram: siInstagram,
  facebook: siFacebook,
  youtube: siYoutube,
  tiktok: siTiktok,
  reddit: siReddit,
  discord: siDiscord,
  xiaohongshu: siXiaohongshu,
  wechat: siWechat,
  whatsapp: siWhatsapp,
  carousell: {
    hex: "FF2636",
    path: "M9 4h6l1.5 2.5H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-10a2 2 0 0 1 2-2h3.5L9 4zm3 5.3a4.2 4.2 0 1 0 0 8.4a4.2 4.2 0 1 0 0-8.4zm0 2a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4z",
  },
  telegram: siTelegram,
  substack: { ...siSubstack, hex: "FF6719" },
  other: { hex: "64748B", path: "M4 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm8 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm8 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" },
} satisfies Record<Platform, { hex: string; path?: string }>;
