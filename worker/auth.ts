import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { derivePassword, hash, HttpError, isAdmin, isAdminEmail, json, month, now, same, site, summary, token, type App, type Ctx, type User } from "./core";

const cookie = (c: Ctx) => new URL(site(c)).protocol === "https:" ? "__Host-promote" : "promote";
const lifetime = 60 * 60 * 24 * 14;
const cookieOptions = (c: Ctx) => ({ path: "/", secure: new URL(site(c)).protocol === "https:", httpOnly: true, sameSite: "Lax" as const });
export const userColumns = "u.id, u.email, u.admin_provisioned, u.plan, u.plan_override, u.credits, u.generation_limit, u.publishing_limit, u.stripe_customer, u.stripe_subscription";

export const authenticate: MiddlewareHandler<App> = async (c, next) => {
  const value = getCookie(c, cookie(c));
  if (!value || !/^[\w-]{43}$/.test(value)) throw new HttpError(401, "Sign in to continue.");
  const user = await c.env.DB.prepare(`SELECT ${userColumns} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await hash(value), now()).first<User>();
  if (!user) throw new HttpError(401, "Sign in to continue.");
  c.set("user", user);
  await next();
};

export const authorizeAdmin: MiddlewareHandler<App> = async (c, next) => {
  if (!isAdmin(c.env, c.get("user"))) throw new HttpError(403, "An administrator account is required.");
  await next();
};

export async function profile(c: Ctx, user: User) {
  return { ...await summary(c.env.DB, user), admin: isAdmin(c.env, user) };
}

async function session(c: Ctx, id: string, password: string) {
  const value = token();
  const previous = getCookie(c, cookie(c));
  const time = now();
  const [, created] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?").bind(time, previous ? await hash(previous) : ""),
    c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) SELECT ?, id, ? FROM users WHERE id = ? AND password = ?").bind(await hash(value), time + lifetime, id, password),
  ]);
  if (!created.meta.changes) throw new HttpError(401, "Credentials changed. Sign in again.");
  setCookie(c, cookie(c), value, { ...cookieOptions(c), maxAge: lifetime });
}

async function credentials(c: Ctx) {
  const ip = c.req.header("CF-Connecting-IP") || "local";
  if (c.env.AUTH_LIMIT && !(await c.env.AUTH_LIMIT.limit({ key: ip })).success) throw new HttpError(429, "Too many sign-in attempts. Try again in a minute.");
  const { email, password } = await json(c);
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, "Enter a valid email address.");
  if (typeof password !== "string" || password.length < 12 || password.length > 128) throw new HttpError(400, "Use a password with 12–128 characters.");
  return { address, password };
}

export const auth = new Hono<App>();
auth.post("/signup", async (c) => {
  const { address, password } = await credentials(c);
  const db = c.env.DB;
  const id = crypto.randomUUID();
  if (isAdminEmail(c.env, address)) throw new HttpError(409, "This address cannot register through the beta signup.");
  const encoded = await derivePassword(password);
  try {
    await db.batch([
      db.prepare("INSERT INTO users (id, email, password, credits) VALUES (?, ?, ?, 0)").bind(id, address, encoded),
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta) SELECT ?, ?, 'grant', ?, value FROM settings WHERE key = 'beta_credits'").bind(crypto.randomUUID(), id, month()),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.email")) throw new HttpError(409, "This email already has an account. Sign in instead.");
    throw error;
  }
  const user = await db.prepare(`SELECT ${userColumns} FROM users u WHERE id = ?`).bind(id).first<User>();
  await session(c, id, encoded);
  return c.json({ user: await profile(c, user!) }, 201);
});

auth.post("/login", async (c) => {
  const { address, password } = await credentials(c);
  const user = await c.env.DB.prepare(`SELECT ${userColumns}, u.password FROM users u WHERE u.email = ?`).bind(address).first<User & { password: string }>();
  const encoded = await derivePassword(password, user?.password.split(".")[0] ?? "AAAAAAAAAAAAAAAAAAAAAA");
  if (!user || !same(user.password, encoded)) throw new HttpError(401, "Email or password is incorrect.");
  await session(c, user.id, user.password);
  return c.json({ user: await profile(c, user) });
});

auth.get("/me", authenticate, async (c) => c.json({ user: await profile(c, c.get("user")) }));

auth.post("/logout", async (c) => {
  const previous = getCookie(c, cookie(c));
  if (previous) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(previous)).run();
  deleteCookie(c, cookie(c), cookieOptions(c));
  return c.json({ ok: true });
});
