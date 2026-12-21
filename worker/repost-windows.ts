import { platformIds, type Platform } from "../shared/catalog.ts";
import type { PostingWindow } from "../shared/evergreen.ts";

const defaults: Record<Platform, number[]> = {
  x: [13, 17, 20], linkedin: [13, 15, 17], threads: [12, 17, 22], instagram: [11, 16, 20],
  facebook: [13, 16, 19], youtube: [16, 19, 22], tiktok: [12, 18, 21], reddit: [14, 17, 21],
  discord: [16, 19, 22], xiaohongshu: [4, 11, 13], wechat: [4, 10, 12], whatsapp: [12, 17, 19],
  carousell: [4, 11, 13], telegram: [7, 13, 16], substack: [8, 12, 17],
  xing: [7, 11, 17], kleinanzeigen: [8, 12, 17], willhaben: [8, 12, 17], ricardo: [8, 12, 17], tutti: [8, 12, 17],
  vk: [7, 13, 16], olx_kz: [7, 13, 16], olx_uz: [7, 13, 16], kaspi: [7, 13, 16], uzum: [7, 13, 16], "2gis": [7, 13, 16],
  other: [12, 17, 20],
};

export async function postingWindows(db: D1Database, campaign: string) {
  const { results } = await db.prepare(`SELECT p.platform, CAST(strftime('%H', a.created_at) AS INTEGER) AS hour,
    COUNT(*) + 2 * COUNT(v.click_id) AS score FROM posts p JOIN clicks a ON a.post_id = p.id
    LEFT JOIN conversions v ON v.click_id = a.id
    WHERE p.campaign_id = ? AND a.created_at >= datetime('now', '-30 days')
    GROUP BY p.platform, hour ORDER BY score DESC, hour`).bind(campaign).all<{ platform: Platform; hour: number }>();
  return Object.fromEntries(platformIds.map((platform) => {
    const hours = results.filter((row) => row.platform === platform && Number.isInteger(row.hour));
    const history = hours.map(({ hour }) => ({ hour, basis: "history" } as const));
    return [platform, [...history, ...defaults[platform].filter((hour) => !history.some((item) => item.hour === hour))
      .map((hour) => ({ hour, basis: "default" } as const))].slice(0, 3)];
  })) as Record<Platform, PostingWindow[]>;
}

export function nextPostingWindow(windows: PostingWindow[], earliest: number) {
  const day = Math.floor(earliest / 86400) * 86400;
  return Math.min(...windows.map(({ hour }) => {
    const slot = day + hour * 3600;
    return slot >= earliest ? slot : slot + 86400;
  }));
}
