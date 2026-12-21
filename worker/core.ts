import type { Context } from "hono";
import { plans, type Plan } from "../shared/catalog.ts";
import { readRequestText } from "./request-body.ts";

export interface Env {
  DB: D1Database;
  AI: Pick<Ai, "run">;
  SITE_URL: string;
  AUTH_LIMIT?: RateLimit;
  RUNTIME?: "vercel";
  ADMIN_EMAILS?: string;
  LOCAL_FIXTURES?: string;
  DRAFT_PROVIDER?: "fixtures";
  BRAND_PAGE_FETCH?: false;
  CONNECTOR_FETCH?: (url: URL, options: RequestInit, addresses: string[]) => Promise<Response>;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_STARTER?: string;
  STRIPE_PRICE_PRO?: string;
  STRIPE_PRICE_GROWTH?: string;
  SOCIAL_TOKEN_KEY?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  LINKEDIN_CLIENT_ID?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  THREADS_CLIENT_ID?: string;
  THREADS_CLIENT_SECRET?: string;
  VIDEO_BACKEND_URL?: string;
  VIDEO_BACKEND_TOKEN?: string;
  ELEVENLABS_API_URL?: string;
  ELEVENLABS_API_KEY?: string;
  ELEVENLABS_VOICE_ID?: string;
  ELEVENLABS_MODEL_ID?: string;
  COMFY_MODAL_URL?: string;
  COMFY_MODAL_TOKEN?: string;
}
export interface User {
  id: string;
  email: string;
  admin_provisioned: number;
  tutorial_seen: number;
  plan: Plan;
  plan_override: Plan | null;
  credits: number;
  generation_limit: number | null;
  publishing_limit: number | null;
  stripe_customer: string | null;
  stripe_subscription: string | null;
}
export type App = { Bindings: Env; Variables: { user: User } };
export type Ctx = Context<App>;
export type Meter = "generation" | "publishing";
export const now = () => Math.floor(Date.now() / 1000);
export const month = () => new Date().toISOString().slice(0, 7);
export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);
export const token = (size = 32) => b64(crypto.getRandomValues(new Uint8Array(size)));
export const hash = async (value: string) => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(value))));
export const isAdminEmail = (env: Env, email: string) => (env.ADMIN_EMAILS ?? "").toLowerCase().split(",").some((item) => item.trim() === email);
export const isAdmin = (env: Env, user: User) => user.admin_provisioned === 1 && isAdminEmail(env, user.email);
export const site = (c: Ctx) => new URL(c.env.SITE_URL).origin;
export const clientIp = (c: Ctx) => c.env.RUNTIME === "vercel"
  ? c.req.header("x-vercel-forwarded-for")?.split(",", 1)[0].trim().slice(0, 64) : c.req.header("CF-Connecting-IP");
export const useDraftFixtures = (env: Env) => env.LOCAL_FIXTURES === "true"
  && (env.DRAFT_PROVIDER === "fixtures" || new URL(env.SITE_URL).hostname === "localhost");

export class HttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 402 | 413 | 415 | 422 | 429 | 502 | 503 | 504;
  constructor(status: HttpError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

export async function json(c: Ctx, limit = 25000): Promise<Record<string, unknown>> {
  if (!c.req.header("Content-Type")?.toLowerCase().startsWith("application/json")) throw new HttpError(400, "Send a JSON request.");
  const raw = await readRequestText(c.req.raw, limit);
  if (raw === null) throw new HttpError(400, "Request too large.");
  const body: unknown = await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid JSON request.");
  return body as Record<string, unknown>;
}

export function str(value: unknown, max: number, field: string, optional = false) {
  if (optional && (value === undefined || value === "")) return "";
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new HttpError(400, `Enter a valid ${field} (up to ${max} characters).`);
  return value.trim();
}

export function int(value: unknown, min: number, max: number, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new HttpError(400, `${field} must be a whole number from ${min} to ${max}.`);
  return value;
}

export async function derivePassword(password: string, salt = token(16)) {
  const key = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(salt), iterations: 100000 }, key, 256);
  return `${salt}.${b64(new Uint8Array(bits))}`;
}

export function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function summary(db: D1Database, user: User) {
  const quota = plans[user.plan_override ?? user.plan];
  const counts = (await db.prepare("SELECT kind, COUNT(*) AS n FROM usage WHERE user_id = ? AND month = ? AND kind IN ('generation','publishing') GROUP BY kind").bind(user.id, month()).all<{ kind: Meter; n: number }>()).results;
  return {
    id: user.id, email: user.email, plan: user.plan_override ?? user.plan, billingPlan: user.plan, credits: user.credits,
    usage: {
      generation: { used: counts.find((row) => row.kind === "generation")?.n ?? 0, limit: user.generation_limit ?? quota.generation },
      publishing: { used: counts.find((row) => row.kind === "publishing")?.n ?? 0, limit: user.publishing_limit ?? quota.publishing },
    },
  };
}

export function charge(db: D1Database, userId: string, kind: Meter, id: string) {
  const quota = Object.entries(plans).map(([key, plan]) => `WHEN '${key}' THEN ${plan[kind]}`).join(" ");
  return db.prepare(`INSERT INTO usage (id, user_id, kind, month, quota, credit_delta)
    SELECT ?, id, ?, ?, COALESCE(${kind}_limit, CASE COALESCE(plan_override, plan) ${quota} END),
      CASE COALESCE(plan_override, plan) WHEN 'beta' THEN -1 ELSE 0 END
    FROM users WHERE id = ?`).bind(id, kind, month(), userId);
}

export function usageFailure(error: unknown): never {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("credits_exhausted")) throw new HttpError(402, "You are out of beta credits.");
  if (message.includes("quota_exhausted")) throw new HttpError(429, "You reached your monthly plan quota.");
  throw error;
}
