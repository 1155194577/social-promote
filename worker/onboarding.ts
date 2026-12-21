import { Hono } from "hono";
import { platforms, type Platform } from "../shared/catalog.ts";
import { frequencies, goals, tones, type OnboardingState, type Preferences } from "../shared/onboarding.ts";
import { HttpError, json, str, type App } from "./core.ts";

type Row = { status: OnboardingState["status"]; preferences: string | null };
export async function getOnboarding(db: D1Database, userId: string): Promise<OnboardingState> {
  const row = await db.prepare("SELECT status, preferences FROM onboarding WHERE user_id = ?").bind(userId).first<Row>();
  return { status: row?.status ?? "pending", preferences: row?.preferences ? JSON.parse(row.preferences) as Preferences : null };
}

function option<T extends string>(value: unknown, choices: Record<T, string>, field: string): T {
  if (typeof value !== "string" || !Object.hasOwn(choices, value)) throw new HttpError(400, `Choose a valid ${field}.`);
  return value as T;
}

export const onboarding = new Hono<App>();
onboarding.get("/", async (c) => c.json(await getOnboarding(c.env.DB, c.get("user").id)));

onboarding.put("/", async (c) => {
  const data = await json(c);
  const name = str(data.name, 100, "product name");
  const url = str(data.url, 2048, "product URL");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.hostname.includes(".")) throw new Error();
  } catch { throw new HttpError(400, "Enter a public HTTPS product URL."); }
  if (!Array.isArray(data.platforms) || data.platforms.length === 0 || data.platforms.length > Object.keys(platforms).length ||
      data.platforms.some((id) => typeof id !== "string" || !Object.hasOwn(platforms, id))) {
    throw new HttpError(400, "Select at least one supported platform.");
  }
  const customPlatform = data.platforms.includes("other") ? str(data.customPlatform, 60, "other social platform") : undefined;
  const preferences: Preferences = {
    name, url, category: str(data.category, 600, "product category or description"),
    goal: option(data.goal, goals, "goal"),
    platforms: [...new Set(data.platforms as Platform[])],
    ...(customPlatform && { customPlatform }),
    audience: str(data.audience, 300, "target audience"),
    regions: str(data.regions, 200, "target regions", true),
    tone: option(data.tone, tones, "brand tone"),
    frequency: option(data.frequency, frequencies, "posting frequency"),
  };
  await c.env.DB.prepare(`INSERT INTO onboarding (user_id, status, preferences) VALUES (?, 'completed', ?)
    ON CONFLICT(user_id) DO UPDATE SET status = excluded.status, preferences = excluded.preferences, updated_at = datetime('now')`)
    .bind(c.get("user").id, JSON.stringify(preferences)).run();
  return c.json({ status: "completed", preferences } satisfies OnboardingState);
});

onboarding.post("/skip", async (c) => {
  const db = c.env.DB;
  const id = c.get("user").id;
  await db.prepare("INSERT INTO onboarding (user_id, status) VALUES (?, 'skipped') ON CONFLICT(user_id) DO NOTHING").bind(id).run();
  return c.json(await getOnboarding(db, id));
});
