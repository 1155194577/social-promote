import { Hono } from "hono";
import { plans, type Plan } from "../shared/catalog.ts";
import { int, HttpError, json, month, usageFailure, type App, type User } from "./core.ts";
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
  return c.json({ betaCredits: await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'beta_credits'").first<number>("value") });
});

admin.patch("/settings", async (c) => {
  const data = await json(c);
  const betaCredits = int(data.betaCredits, 0, 100000, "Beta credits");
  await c.env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'beta_credits'").bind(betaCredits).run();
  return c.json({ betaCredits });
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
