import type { Plan, Platform } from "../shared/catalog";

export interface Profile {
  id: string;
  email: string;
  plan: Plan;
  billingPlan: Plan;
  credits: number;
  admin: boolean;
  usage: Record<"generation" | "publishing", { used: number; limit: number }>;
}
export interface Analytics {
  campaigns: number;
  clicks: number;
  platforms: { platform: Platform; clicks: number }[];
  referrers: { referrer: string; clicks: number }[];
  posts: { id: string; platform: Platform; title: string; hook: string; clicks: number }[];
  timeline: { date: string; clicks: number }[];
}
export interface Account { platform: Platform; connected: boolean; supported: boolean; expiresAt?: number }
export interface Job { id: string; platform: Platform; status: string; title: string; hook: string; scheduled_at: number; error: string | null }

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
