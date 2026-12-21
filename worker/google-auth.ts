import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { verifyWithJwks } from "hono/jwt";
import { plans } from "../shared/catalog.ts";
import { isValidCode, normalizeCode } from "../shared/promos.ts";
import { hash, HttpError, now, same, site, token, type Ctx, type Env } from "./core.ts";

const lifetime = 600;
const callback = (c: Ctx) => `${site(c)}/api/auth/google/callback`;
const stateCookie = (c: Ctx) => site(c).startsWith("https:") ? "__Host-promote-google" : "promote-google";
const cookieOptions = (c: Ctx) => ({ path: "/", secure: site(c).startsWith("https:"), httpOnly: true, sameSite: "Lax" as const });
const stateKey = (secret: string) => `social-promote:google-state:${secret}`;

export function googleConfig(env: Env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const secret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && secret ? { clientId, secret } : null;
}
type Config = NonNullable<ReturnType<typeof googleConfig>>;
type Flow = { state: string; verifier: string; nonce: string; expires: number; plan: string; screen: string; linkSession: string; returnTo?: string; ref?: string };

function returnPath(origin: string, value?: string) {
  if (!value || value.length > 1024 || !/^\/(?![/\\])/.test(value) || /[\t\r\n]/.test(value)) return;
  const url = new URL(value, origin);
  if (url.origin === origin && !url.pathname.startsWith("//")) return url.pathname + url.search + url.hash;
}

export async function startGoogle(c: Ctx, config: Config, linkSession: string) {
  const requestedPlan = c.req.query("plan");
  const requestedRef = normalizeCode(c.req.query("ref"));
  const flow: Flow = {
    state: token(), verifier: token(), nonce: token(), expires: now() + lifetime,
    plan: requestedPlan && requestedPlan !== "beta" && Object.hasOwn(plans, requestedPlan) ? `?plan=${requestedPlan}` : "",
    screen: linkSession ? "/settings" : c.req.query("screen") === "signup" ? "/signup" : "/login",
    linkSession,
    returnTo: linkSession ? undefined : returnPath(site(c), c.req.query("returnTo")),
    ref: !linkSession && requestedRef && isValidCode(requestedRef) ? requestedRef : undefined,
  };
  await setSignedCookie(c, stateCookie(c), JSON.stringify(flow), stateKey(config.secret), { ...cookieOptions(c), maxAge: lifetime });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: callback(c), response_type: "code", scope: "openid email",
    state: flow.state, nonce: flow.nonce, code_challenge: await hash(flow.verifier), code_challenge_method: "S256",
  }).toString();
  return c.redirect(url.toString());
}

export async function googleFlow(c: Ctx, config: Config): Promise<Flow> {
  const name = stateCookie(c);
  const signed = await getSignedCookie(c, stateKey(config.secret), name);
  deleteCookie(c, name, cookieOptions(c));
  const state = c.req.query("state");
  if (typeof signed === "string" && state && /^[\w-]{43}$/.test(state)) {
    const flow: Flow = JSON.parse(signed);
    if (flow.expires > now() && same(flow.state, state)) return flow;
  }
  throw new HttpError(400, "Google sign-in expired or could not be verified. Start again from the sign-in page.");
}

export async function googleIdentity(c: Ctx, config: Config, flow: Flow, code: string) {
  const options = { redirect: "error", signal: AbortSignal.timeout(10000) } as const;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    ...options, method: "POST",
    body: new URLSearchParams({
      client_id: config.clientId, client_secret: config.secret, redirect_uri: callback(c),
      code, code_verifier: flow.verifier, grant_type: "authorization_code",
    }),
  });
  if (!response.ok) return null;
  const { id_token } = await response.json<{ id_token?: string }>();
  if (typeof id_token !== "string") return null;
  const claims = await verifyWithJwks(id_token, {
    jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
    allowedAlgorithms: ["RS256"],
    verification: { iss: /^(https:\/\/)?accounts\.google\.com$/, aud: config.clientId },
  }, options);
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (typeof claims.exp !== "number" || typeof claims.iat !== "number" || claims.aud !== config.clientId ||
      (claims.azp !== undefined && claims.azp !== config.clientId) || claims.nonce !== flow.nonce ||
      typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255 ||
      claims.email_verified !== true || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { sub: claims.sub, email };
}
