import { Hono } from "hono";
import { plans, type Plan } from "../shared/catalog.ts";
import { isValidCode, normalizeCode, type PromoCodeItem } from "../shared/promos.ts";
import { int, HttpError, json, month, str, usageFailure, type App, type User } from "./core.ts";
import { getReferralCredits } from "./promos.ts";
import { traction } from "./traction.ts";

export const admin = new Hono<App>();

admin.get("/users", async (c) => {
  const email = (c.req.query("q") || "").trim().toLowerCase().slice(0, 254);
  const cursor = c.req.query("before") || "";
  const result = await c.env.DB.prepare(`SELECT u.id, u.email, u.plan, u.plan_override, u.credits, u.generation_limit, u.publishing_limit, u.created_at, u.rowid AS cursor,
    COALESCE(o.status, 'pending') AS onboarding_status FROM users u LEFT JOIN onboarding o ON o.user_id = u.id
    WHERE (? = '' OR instr(u.email, ?) > 0) AND (? = '' OR u.rowid < CAST(NULLIF(?, '') AS BIGINT)) ORDER BY u.rowid DESC LIMIT 51`)
    .bind(email, email, cursor, cursor).all<User & { created_at: string; cursor: number }>();
  const users = result.results.slice(0, 50);
  return c.json({ users, next: result.results.length > 50 ? users.at(-1)!.cursor : null });
});

admin.patch("/users/:id", async (c) => {
  const data = await json(c);
  const db = c.env.DB;
  const id = c.req.param("id");
  if (!await db.prepare("SELECT id FROM users WHERE id = ?").bind(id).first()) throw new HttpError(404, "No matching user.");
  const statements: D1PreparedStatement[] = [];
  if (data.creditDelta !== undefined) {
    const delta = int(data.creditDelta, -100000, 100000, "Credit adjustment");
    statements.push(db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta, actor_id) VALUES (?, ?, 'adjustment', ?, ?, ?)").bind(crypto.randomUUID(), id, month(), delta, c.get("user").id));
  }
  if (data.planOverride !== undefined) {
    if (data.planOverride !== null && (typeof data.planOverride !== "string" || !Object.hasOwn(plans, data.planOverride))) throw new HttpError(400, "Unknown plan.");
    statements.push(db.prepare("UPDATE users SET plan_override = ? WHERE id = ?").bind(data.planOverride as Plan | null, id));
  }
  for (const field of ["generation_limit", "publishing_limit"] as const) {
    if (data[field] === undefined) continue;
    const limit = data[field] === null ? null : int(data[field], 0, 100000, field.replace("_", " "));
    statements.push(db.prepare(`UPDATE users SET ${field} = ? WHERE id = ?`).bind(limit, id));
  }
  if (!statements.length) throw new HttpError(400, "Send at least one adjustment.");
  await db.batch(statements).catch(usageFailure);
  return c.json({ ok: true });
});

admin.get("/settings", async (c) => {
  const [betaCredits, referralCredits] = await Promise.all([
    c.env.DB.prepare("SELECT value FROM settings WHERE key = 'beta_credits'").first<number>("value"),
    getReferralCredits(c.env.DB),
  ]);
  return c.json({ betaCredits, referralCredits });
});

admin.patch("/settings", async (c) => {
  const data = await json(c);
  const statements: D1PreparedStatement[] = [];
  if (data.betaCredits !== undefined) {
    const betaCredits = int(data.betaCredits, 0, 100000, "Beta credits");
    statements.push(c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'beta_credits'").bind(betaCredits));
  }
  if (data.referralCredits !== undefined) {
    const referralCredits = int(data.referralCredits, 0, 100000, "Referral credits");
    statements.push(c.env.DB.prepare("INSERT INTO settings (key, value) VALUES ('referral_credits', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(referralCredits));
  }
  if (!statements.length) throw new HttpError(400, "Send at least one setting.");
  await c.env.DB.batch(statements);
  const [betaCredits, referralCredits] = await Promise.all([
    c.env.DB.prepare("SELECT value FROM settings WHERE key = 'beta_credits'").first<number>("value"),
    getReferralCredits(c.env.DB),
  ]);
  return c.json({ betaCredits, referralCredits });
});

function parseExpiresAt(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value <= 0) throw new HttpError(400, "Enter a valid expiration date.");
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T23:59:59Z` : trimmed;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || ms <= 0) throw new HttpError(400, "Enter a valid expiration date.");
    return Math.floor(ms / 1000);
  }
  throw new HttpError(400, "Enter a valid expiration date.");
}

admin.get("/promos", async (c) => {
  const [promos, referralCredits] = await Promise.all([
    c.env.DB.prepare("SELECT id, code, credits, max_redemptions, redemptions_count, expires_at, active, note, created_at FROM promo_codes ORDER BY created_at DESC")
      .all<PromoCodeItem>(),
    getReferralCredits(c.env.DB),
  ]);
  return c.json({ promos: promos.results, referralCredits });
});

admin.post("/promos", async (c) => {
  const data = await json(c);
  const code = normalizeCode(data.code);
  if (!isValidCode(code)) throw new HttpError(400, "Use 3–32 letters, numbers, hyphens, or underscores for the promo code.");
  const credits = int(data.credits, 1, 100000, "Bonus credits");
  const maxRedemptions = data.maxRedemptions === undefined || data.maxRedemptions === null || data.maxRedemptions === ""
    ? null
    : int(data.maxRedemptions, 1, 1000000, "Max redemptions");
  const expiresAt = parseExpiresAt(data.expiresAt);
  const note = str(data.note, 200, "note", true);
  const db = c.env.DB;
  if (await db.prepare("SELECT id FROM users WHERE referral_code = ?").bind(code).first()) {
    throw new HttpError(409, "This code conflicts with an existing user invitation code.");
  }
  const id = crypto.randomUUID();
  try {
    await db.prepare("INSERT INTO promo_codes (id, code, credits, max_redemptions, expires_at, active, note, created_by) VALUES (?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(id, code, credits, maxRedemptions, expiresAt, note, c.get("user").id).run();
  } catch (error) {
    if (error instanceof Error && (error.message.includes("UNIQUE") || error.message.includes("unique"))) {
      throw new HttpError(409, "A promo code with this name already exists.");
    }
    throw error;
  }
  const promo = await db.prepare("SELECT id, code, credits, max_redemptions, redemptions_count, expires_at, active, note, created_at FROM promo_codes WHERE id = ?")
    .bind(id).first<PromoCodeItem>();
  return c.json({ promo }, 201);
});

admin.patch("/promos/:id", async (c) => {
  const data = await json(c);
  const db = c.env.DB;
  const id = c.req.param("id");
  const existing = await db.prepare("SELECT id, redemptions_count FROM promo_codes WHERE id = ?").bind(id).first<{ id: string; redemptions_count: number }>();
  if (!existing) throw new HttpError(404, "No matching promo code.");
  const updates: string[] = [];
  const params: unknown[] = [];
  if (data.active !== undefined) {
    if (typeof data.active !== "boolean") throw new HttpError(400, "Active must be true or false.");
    updates.push("active = ?");
    params.push(data.active ? 1 : 0);
  }
  if (data.credits !== undefined) {
    updates.push("credits = ?");
    params.push(int(data.credits, 1, 100000, "Bonus credits"));
  }
  if (data.maxRedemptions !== undefined) {
    const maxRedemptions = data.maxRedemptions === null || data.maxRedemptions === ""
      ? null
      : int(data.maxRedemptions, 1, 1000000, "Max redemptions");
    if (maxRedemptions !== null && maxRedemptions < existing.redemptions_count) {
      throw new HttpError(400, `Max redemptions cannot be lower than current redemptions (${existing.redemptions_count}).`);
    }
    updates.push("max_redemptions = ?");
    params.push(maxRedemptions);
  }
  if (data.expiresAt !== undefined) {
    updates.push("expires_at = ?");
    params.push(parseExpiresAt(data.expiresAt));
  }
  if (data.note !== undefined) {
    updates.push("note = ?");
    params.push(str(data.note, 200, "note", true));
  }
  if (!updates.length) throw new HttpError(400, "Send at least one change.");
  params.push(id);
  await db.prepare(`UPDATE promo_codes SET ${updates.join(", ")} WHERE id = ?`).bind(...params).run();
  const promo = await db.prepare("SELECT id, code, credits, max_redemptions, redemptions_count, expires_at, active, note, created_at FROM promo_codes WHERE id = ?")
    .bind(id).first<PromoCodeItem>();
  return c.json({ promo });
});

admin.delete("/promos/:id", async (c) => {
  const id = c.req.param("id");
  const result = await c.env.DB.prepare("DELETE FROM promo_codes WHERE id = ? AND redemptions_count = 0").bind(id).run();
  if (!result.meta.changes) {
    const existing = await c.env.DB.prepare("SELECT redemptions_count FROM promo_codes WHERE id = ?").bind(id).first<{ redemptions_count: number }>();
    if (existing) throw new HttpError(409, "Used promo codes cannot be deleted; pause them instead.");
    throw new HttpError(404, "No matching promo code.");
  }
  return c.json({ ok: true });
});

admin.get("/stats", async (c) => {
  const db = c.env.DB;
  const [analytics, stats] = await Promise.all([
    traction(db),
    db.batch<{ users: number }>([
      db.prepare("SELECT COUNT(*) AS users FROM users"),
      db.prepare('SELECT kind, COUNT(*) AS count, SUM(credit_delta) AS "creditDelta" FROM usage WHERE month = ? GROUP BY kind').bind(month()),
      db.prepare("SELECT status, COUNT(*) AS count FROM queue GROUP BY status"),
    ]),
  ]);
  return c.json({ ...analytics, users: Number(stats[0].results[0].users), usage: stats[1].results, queue: stats[2].results });
});

admin.post("/demo-plan", async (c) => {
  if (c.env.STRIPE_SECRET_KEY) throw new HttpError(409, "Use Stripe to change billing plans.");
  const data = await json(c);
  if (typeof data.plan !== "string" || !Object.hasOwn(plans, data.plan)) throw new HttpError(400, "Unknown plan.");
  const target = typeof data.email === "string" ? data.email.trim().toLowerCase() : c.get("user").email;
  const result = await c.env.DB.prepare("UPDATE users SET plan = ? WHERE email = ?").bind(data.plan, target).run();
  if (!result.meta.changes) throw new HttpError(404, "No matching user.");
  return c.json({ ok: true });
});
