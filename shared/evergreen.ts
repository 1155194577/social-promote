import type { Platform } from "./catalog";

export const winnerMetrics = ["clicks", "engagement", "conversions"] as const;
export type WinnerMetric = typeof winnerMetrics[number];
export type PostingWindow = { hour: number; basis: "history" | "default" };
export type EvergreenRule = {
  id: string; platform: Platform; metric: WinnerMetric; minimum: number; interval_days: number; enabled: number;
  next_check: number; last_scheduled_at: number | null; reason: string | null;
};
