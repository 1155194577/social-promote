import type { Plan, Platform } from "../shared/catalog";

import { assetSizeError, type Asset } from "../shared/assets";

export interface Profile {
  id: string;
  email: string;
  plan: Plan;
  billingPlan: Plan;
  credits: number;
  admin: boolean;
  tutorialSeen: boolean;
  usage: Record<"generation" | "publishing", { used: number; limit: number }>;
}
export interface Analytics {
  campaigns: number;
  clicks: number;
  visitors: number;
  repeats: number;
  conversions: number;
  platforms: { platform: Platform; clicks: number }[];
  referrers: { referrer: string; clicks: number }[];
  posts: { id: string; platform: Platform; variant: Variant; title: string; hook: string; clicks: number }[];
  timeline: { date: string; clicks: number }[];
  hourly: Analytics["timeline"];
  countries: Breakdown[];
  devices: Breakdown[];
  systems: Breakdown[];
  browsers: Breakdown[];
}
export type Breakdown = { label: string; clicks: number };
export type Counts = Record<"likes" | "comments" | "shares" | "views", number | null>;
export type Variant = "A" | "B";
export type Publication = Counts & {
  id: string; post_id: string; platform: Platform; variant: Variant; title: string; hook: string;
  external_id: string | null; source: "manual" | "api" | null; sync_status: string; updated_at: number | null; published_at: number | null;
};
export type Engagement = {
  totals: Counts; publications: Publication[]; next: string | null;
  feed: { id: string; parent_id: string | null; publication_id: string; variant: Variant; platform: Platform;
    title: string; author: string; body: string; created_at: number; source: "manual" | "api" }[];
};
type Sample = { clicks: number; visitors: number; converted: number; metrics: Counts };
export type Experiment = { a: Sample; b: Sample; startedAt: string; overlap: number;
  result: { rateA: number | null; rateB: number | null; lift: number | null; confidence: number | null; winner: Variant | null } };
export type AnalyticsAccounts = { enabled: boolean; platforms: Platform[]; connected: Platform[] };
export interface Account { platform: Platform; connected: boolean; supported: boolean; expiresAt?: number }
export interface Job { id: string; platform: Platform; variant: Variant; status: string; title: string; hook: string; scheduled_at: number; error: string | null }

export type CrmStage = "new" | "contacted" | "qualified" | "won" | "lost";
export type CrmItem = {
  id: string; lead_id: string; title: string; stage: CrmStage; value_cents: number; currency: string;
  name: string; email: string; company: string; lead_notes: string; campaign_title: string | null;
  platform: string | null; variant: Variant | null; country: string | null; post_hook: string | null; post_code: string | null;
  source: "form" | "webhook" | "manual";
};
export type CrmMoney = { currency: string; openPipelineCents: number; wonRevenueCents: number };
type CrmBreakdown = { key: string; label: string; leads: number; byCurrency: CrmMoney[] };
export type CrmPipeline = {
  items: CrmItem[];
  campaigns: { id: string; title: string }[];
  summary: {
    totalLeads: number; totalDeals: number; winRate: number; byStage: Record<CrmStage, number>; byCurrency: CrmMoney[];
    byPlatform: CrmBreakdown[]; byPost: CrmBreakdown[]; byCountry: CrmBreakdown[];
  };
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    const error = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "The request failed.";
    throw new ApiError(response.status, error);
  }
  return result as T;
}

export const message = (error: unknown) => error instanceof Error ? error.message : "The request failed.";

export async function uploadAsset(file: File, options: { name?: string; campaignId?: string; onProgress?: (percent: number) => void } = {}) {
  const validation = assetSizeError(file.size);
  if (validation) throw new Error(validation);
  const form = new FormData();
  form.set("file", file);
  if (options.name?.trim()) form.set("name", options.name.trim());
  if (options.campaignId) form.set("campaignId", options.campaignId);
  return new Promise<Asset>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/assets");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(Math.round(event.loaded / event.total * 100));
    };
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.asset) resolve(xhr.response.asset);
      else reject(new ApiError(xhr.status, xhr.response?.error || "The asset could not be uploaded."));
    };
    xhr.onerror = () => reject(new Error("The upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}
