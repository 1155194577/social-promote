import { Hono, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { clientIp, derivePassword, hash, HttpError, isAdmin, isAdminEmail, json, month, now, same, site, summary, token, type App, type Ctx, type User } from "./core.ts";
import { googleConfig, googleFlow, googleIdentity, startGoogle } from "./google-auth.ts";
import { generateReferralCode, resolveCodeForSignup, signupCodeStatements, tryRedeemForNewGoogleUser } from "./promos.ts";

const cookie = (c: Ctx) => new URL(site(c)).protocol === "https:" ? "__Host-promote" : "promote";
const lifetime = 60 * 60 * 24 * 14;
const cookieOptions = (c: Ctx) => ({ path: "/", secure: new URL(site(c)).protocol === "https:", httpOnly: true, sameSite: "Lax" as const });
export const userColumns = "u.id, u.email, u.admin_provisioned, u.tutorial_seen, u.plan, u.plan_override, u.credits, u.generation_limit, u.publishing_limit, u.stripe_customer, u.stripe_subscription";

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
  return { ...await summary(c.env.DB, user), admin: isAdmin(c.env, user), tutorialSeen: user.tutorial_seen === 1 };
}

async function session(c: Ctx, id: string, credential: { password: string } | { googleSub: string }) {
  const value = token();
  const previous = getCookie(c, cookie(c));
  const time = now();
  const [condition, expected] = "password" in credential ? ["password = ?", credential.password] : ["google_sub = ? AND admin_provisioned = 0", credential.googleSub];
  const lockUser = c.env.RUNTIME === "vercel" ? " FOR SHARE" : "";
  const [, created] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?").bind(time, previous ? await hash(previous) : ""),
    c.env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) SELECT ?, id, ? FROM users WHERE id = ? AND ${condition}${lockUser}`).bind(await hash(value), time + lifetime, id, expected),
  ]);
  if (!created.meta.changes) throw new HttpError(401, "Credentials changed. Sign in again.");
  setCookie(c, cookie(c), value, { ...cookieOptions(c), maxAge: lifetime });
}

async function limitAuth(c: Ctx) {
  const ip = clientIp(c) || "local";
  if (c.env.AUTH_LIMIT && !(await c.env.AUTH_LIMIT.limit({ key: ip })).success) throw new HttpError(429, "Too many sign-in attempts. Try again in a minute.");
}

async function credentials(c: Ctx) {
  await limitAuth(c);
  const { email, password, code, promoCode, inviteCode } = await json(c);
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new HttpError(400, "Enter a valid email address.");
  if (typeof password !== "string" || password.length < 12 || password.length > 128) throw new HttpError(400, "Use a password with 12–128 characters.");
  return { address, password, code: code ?? promoCode ?? inviteCode };
}

export const auth = new Hono<App>();
auth.get("/google/status", (c) => c.json({ enabled: Boolean(googleConfig(c.env)) }));

auth.get("/google", async (c) => {
  const config = googleConfig(c.env);
  if (!config) throw new HttpError(503, "Google sign-in is not configured. Continue with email and password.");
  await limitAuth(c);
  const link = c.req.query("link") === "1";
  const current = link && getCookie(c, cookie(c));
  if (link && (!current || !/^[\w-]{43}$/.test(current))) throw new HttpError(401, "Sign in before linking a Google account.");
  return startGoogle(c, config, current ? await hash(current) : "");
});

auth.get("/google/callback", async (c) => {
  const config = googleConfig(c.env);
  if (!config) throw new HttpError(503, "Google sign-in is not configured. Continue with email and password.");
  const flow = await googleFlow(c, config);
  c.header("Referrer-Policy", "no-referrer");
  const finish = (status: string) => {
    const params = new URLSearchParams(flow.plan.replace(/^\?/, ""));
    if (flow.ref && flow.screen === "/signup") params.set("ref", flow.ref);
    params.set("google", status);
    return c.redirect(`${flow.screen}?${params.toString()}`);
  };
  const code = c.req.query("code");
  if (!code || c.req.query("error")) return finish("failed");
  const identity = await googleIdentity(c, config, flow, code).catch(() => null);
  if (!identity || isAdminEmail(c.env, identity.email)) return finish("failed");
  const { sub, email } = identity;
  const db = c.env.DB;
  if (flow.linkSession) {
    const current = getCookie(c, cookie(c));
    if (!current || !same(await hash(current), flow.linkSession)) return finish("failed");
    const linked = await db.prepare(`UPDATE users SET google_sub = ? WHERE email = ? AND admin_provisioned = 0
      AND (google_sub IS NULL OR google_sub = ?)
      AND id = (SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?)
      AND NOT EXISTS (SELECT 1 FROM users AS other WHERE other.google_sub = ? AND other.id <> users.id)
      RETURNING id`).bind(sub, email, sub, flow.linkSession, now(), sub).first<{ id: string }>();
    return finish(linked ? "linked" : "failed");
  }

  const id = crypto.randomUUID();
  const referralCode = generateReferralCode();
  await db.batch([
    db.prepare(`INSERT INTO users (id, email, password, credits, google_sub, referral_code)
      VALUES (?, ?, '', 0, ?, ?) ON CONFLICT DO NOTHING`).bind(id, email, sub, referralCode),
    db.prepare(`INSERT INTO usage (id, user_id, kind, month, credit_delta)
      SELECT ?, u.id, 'grant', ?, s.value FROM users u CROSS JOIN settings s
      WHERE u.id = ? AND s.key = 'beta_credits'`).bind(crypto.randomUUID(), month(), id),
  ]);
  const user = await db.prepare("SELECT id, email, admin_provisioned FROM users WHERE google_sub = ?")
    .bind(sub).first<Pick<User, "id" | "email" | "admin_provisioned">>();
  if (!user) return finish("link_required");
  if (user.admin_provisioned || isAdminEmail(c.env, user.email)) return finish("failed");
  if (user.id === id && flow.ref) await tryRedeemForNewGoogleUser(db, user.id, flow.ref);
  await session(c, user.id, { googleSub: sub });
  return c.redirect(user.id === id ? `/onboarding${flow.plan}` : flow.returnTo ?? (flow.plan ? `/billing${flow.plan}` : "/"));
});

auth.post("/signup", async (c) => {
  const { address, password, code } = await credentials(c);
  const db = c.env.DB;
  const id = crypto.randomUUID();
  if (isAdminEmail(c.env, address)) throw new HttpError(409, "This address cannot register through the beta signup.");
  const resolved = await resolveCodeForSignup(db, code);
  const encoded = await derivePassword(password);
  const referralCode = generateReferralCode();
  try {
    await db.batch([
      db.prepare("INSERT INTO users (id, email, password, credits, referral_code) VALUES (?, ?, ?, 0, ?)").bind(id, address, encoded, referralCode),
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta) SELECT ?, ?, 'grant', ?, value FROM settings WHERE key = 'beta_credits'").bind(crypto.randomUUID(), id, month()),
      ...signupCodeStatements(db, id, resolved),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: users.email")) throw new HttpError(409, "This email already has an account. Sign in instead.");
    if (error instanceof Error && error.message.includes("promo_unavailable")) throw new HttpError(400, "This promo code is inactive, expired, or has reached its redemption limit.");
    throw error;
  }
  const user = await db.prepare(`SELECT ${userColumns} FROM users u WHERE id = ?`).bind(id).first<User>();
  await session(c, id, { password: encoded });
  return c.json({ user: await profile(c, user!) }, 201);
});

auth.post("/login", async (c) => {
  const { address, password } = await credentials(c);
  const user = await c.env.DB.prepare(`SELECT ${userColumns}, u.password FROM users u WHERE u.email = ?`).bind(address).first<User & { password: string }>();
  const encoded = await derivePassword(password, user?.password.split(".")[0] || "AAAAAAAAAAAAAAAAAAAAAA");
  if (!user || !same(user.password, encoded)) throw new HttpError(401, "Email or password is incorrect.");
  await session(c, user.id, { password: user.password });
  return c.json({ user: await profile(c, user) });
});

auth.get("/me", authenticate, async (c) => c.json({ user: await profile(c, c.get("user")) }));

auth.put("/me/tutorial", authenticate, async (c) => {
  await c.env.DB.prepare("UPDATE users SET tutorial_seen = 1 WHERE id = ? AND tutorial_seen = 0").bind(c.get("user").id).run();
  return c.json({ ok: true });
});

auth.post("/logout", async (c) => {
  const previous = getCookie(c, cookie(c));
  if (previous) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(previous)).run();
  deleteCookie(c, cookie(c), cookieOptions(c));
  return c.json({ ok: true });
});
