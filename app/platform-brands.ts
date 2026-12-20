import { siDiscord, siFacebook, siInstagram, siReddit, siThreads, siTiktok, siWechat, siWhatsapp, siX, siXiaohongshu, siYoutube } from "simple-icons";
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
} satisfies Record<Platform, { hex: string; path?: string }>;
