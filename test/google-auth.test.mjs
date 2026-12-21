import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { sign } from "hono/jwt";

const workerUrl = new URL("../worker/", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith(workerUrl) && !specifier.endsWith(".ts")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith(workerUrl) && url.endsWith(".ts")) {
      const source = stripTypeScriptTypes(readFileSync(new URL(url), "utf8"), { mode: "transform" });
      return { format: "module", source, shortCircuit: true };
    }
    return next(url, context);
  },
});
const { default: worker } = await import("../worker/index.ts");
hooks.deregister();

const site = "https://promote.example.com";
const prefix = "/api/auth";
const sessionName = "__Host-promote";
const stateName = "__Host-promote-google";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...privateKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256" };
const cert = { ...publicKey.export({ format: "jwk" }), kid: jwk.kid, alg: jwk.alg };
const sha256 = (value) => createHash("sha256").update(value).digest("base64url");

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).sort()) db.exec(readFileSync(new URL(file, migrations), "utf8"));
  const env = {
    SITE_URL: site, ADMIN_EMAILS: "admin@example.com",
    GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret",
    DB: {
      prepare(sql) {
        return { bind(...args) {
          const stmt = db.prepare(sql);
          return {
            run: async () => ({ meta: { changes: stmt.run(...args).changes } }),
            all: async () => ({ results: stmt.all(...args) }),
            first: async (key) => {
              const row = stmt.get(...args);
              return key === undefined ? row ?? null : row?.[key] ?? null;
            },
          };
        } };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = await Promise.all(statements.map((stmt) => stmt.run()));
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
  const request = (path, cookie, body) => worker.fetch(new Request(site + prefix + path, {
    headers: { ...(cookie && { Cookie: cookie }), ...(body && { "Content-Type": "application/json", Origin: site }) },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  }), env);
  async function start(query = "", session) {
    const response = await request("/google" + query, session);
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get("Location"));
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(url.searchParams.get("redirect_uri"), site + prefix + "/google/callback");
    assert.equal(url.searchParams.get("scope"), "openid email");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const cookie = response.headers.getSetCookie()[0];
    assert.match(cookie, /^__Host-promote-google=.*; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const queryOut = url.searchParams;
    return {
      query: queryOut, cookie: cookie.split(";", 1)[0],
      callback: `/google/callback?code=google-code&state=${queryOut.get("state")}`,
    };
  }
  return { db, env, request, start };
}

function exchange(t, flow, overrides = {}) {
  const calls = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [cert] });
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(options.method, "POST");
    assert.equal(options.body.get("client_id"), "test-client");
    assert.equal(options.body.get("client_secret"), "test-secret");
    assert.equal(options.body.get("redirect_uri"), site + prefix + "/google/callback");
    assert.equal(options.body.get("code"), "google-code");
    assert.equal(options.body.get("grant_type"), "authorization_code");
    assert.equal(sha256(options.body.get("code_verifier")), flow.query.get("code_challenge"));
    const iat = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://accounts.google.com", aud: "test-client", sub: "google-sub", nonce: flow.query.get("nonce"),
      iat, exp: iat + 300, email: "user@example.com", email_verified: true, ...overrides,
    };
    return Response.json({ id_token: await sign(claims, jwk, "RS256") });
  });
  return calls.mock;
}

function session(response) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(sessionName + "="));
  assert.ok(cookie, "expected standard session cookie");
  assert.match(cookie, /; HttpOnly; Secure; SameSite=Lax$/);
  return cookie.split(";", 1)[0];
}

test("Google fallback hides the option when either secret is missing and preserves password login", async (t) => {
  const { request, env } = setup(t);
  for (const key of ["GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_ID"]) {
    const value = env[key];
    delete env[key];
    assert.deepEqual(await (await request("/google/status")).json(), { enabled: false });
    for (const route of ["/google", "/google/callback"]) assert.equal((await request(route)).status, 503);
    env[key] = value;
  }
  assert.deepEqual(await (await request("/google/status")).json(), { enabled: true });
  delete env.GOOGLE_CLIENT_SECRET;
  const credentials = { email: "user@example.com", password: "long-test-password" };
  assert.equal((await request("/signup", "", credentials)).status, 201);
  assert.equal((await request("/login", "", credentials)).status, 200);
});

test("callback rejects missing, mismatched, expired or unsigned state without exchanging a code", async (t) => {
  const { request, start } = setup(t);
  const flow = await start();
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("invalid state must not trigger an exchange"));
  const last = flow.cookie.slice(-8);
  const tampered = flow.cookie.slice(0, -8) + (last[0] === "A" ? "B" : "A") + last.slice(1);
  for (const [path, cookie] of [
    [flow.callback, ""], [flow.callback, tampered],
    ["/google/callback?code=google-code&state=" + "A".repeat(43), flow.cookie],
  ]) {
    const response = await request(path, cookie);
    assert.equal(response.status, 400);
    assert.match(response.headers.getSetCookie()[0], new RegExp(`^${stateName}=; Max-Age=0`));
  }
  t.mock.method(Date, "now", () => new Date().getTime() + 601_000);
  assert.equal((await request(flow.callback, flow.cookie)).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a new verified Google subject gets one configured beta credit grant and a normal session", async (t) => {
  const { db, request, start } = setup(t);
  db.exec("UPDATE settings SET value = 77 WHERE key = 'beta_credits'");
  const flow = await start("?screen=signup&plan=pro");
  let fetch = exchange(t, flow);
  const response = await request(flow.callback, flow.cookie);
  assert.equal(response.headers.get("Location"), "/onboarding?plan=pro");
  assert.match(response.headers.getSetCookie()[0], new RegExp(`^${stateName}=; Max-Age=0`));
  const me = (await (await request("/me", session(response))).json()).user;
  assert.equal(me.credits, 77);
  assert.equal(me.plan, "beta");
  assert.equal(me.admin, false);
  assert.equal(fetch.callCount(), 2);
  fetch.restore();

  const returning = await start();
  fetch = exchange(t, returning, { email: "changed@example.com" });
  const second = await request(returning.callback, returning.cookie);
  assert.equal(second.headers.get("Location"), "/");
  assert.equal((await (await request("/me", session(second))).json()).user.id, me.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usage WHERE kind = 'grant'").get().n, 1);
  assert.equal(fetch.callCount(), 2);
});

test("only a verified email and matching ID token nonce can create an account", async (t) => {
  const { db, request, start } = setup(t);
  for (const claims of [{ email_verified: false }, { nonce: "another-flow" }, { email: "admin@example.com" }]) {
    const flow = await start();
    const fetch = exchange(t, flow, claims);
    const response = await request(flow.callback, flow.cookie);
    assert.equal(response.headers.get("Location"), "/login?google=failed");
    assert.equal(response.headers.getSetCookie().length, 1);
    fetch.restore();
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);
});

test("returning Google users resume their workspace link and unsafe destinations are ignored", async (t) => {
  const { db, request, start } = setup(t);
  db.exec("INSERT INTO users (id, email, password, credits, google_sub) VALUES ('existing', 'user@example.com', '', 20, 'google-sub')");
  for (const [returnTo, expected] of [
    ["/campaigns?view=drafts#latest", "/campaigns?view=drafts#latest"],
    ["https://example.net/campaigns", "/billing?plan=pro"],
    ["//example.net/campaigns", "/billing?plan=pro"],
    ["/\\example.net/campaigns", "/billing?plan=pro"],
    ["/../..//example.net/campaigns", "/billing?plan=pro"],
  ]) {
    const flow = await start(`?plan=pro&returnTo=${encodeURIComponent(returnTo)}`);
    const fetch = exchange(t, flow);
    const response = await request(flow.callback, flow.cookie);
    assert.equal(response.headers.get("Location"), expected);
    session(response);
    fetch.restore();
  }
});

test("an existing user proves control of their password account before linking Google, without a second grant", async (t) => {
  const { db, request, start } = setup(t);
  const credentials = { email: "user@example.com", password: "long-test-password" };
  const signup = await request("/signup", "", credentials);
  const { user } = await signup.json();
  const current = session(signup);
  const anonymous = await start();
  let fetch = exchange(t, anonymous);
  const blocked = await request(anonymous.callback, anonymous.cookie);
  assert.equal(blocked.headers.get("Location"), "/login?google=link_required");
  assert.equal(blocked.headers.getSetCookie().length, 1);
  fetch.restore();

  const linkedFlow = await start("?link=1", current);
  fetch = exchange(t, linkedFlow);
  assert.equal((await request(linkedFlow.callback, linkedFlow.cookie)).headers.get("Location"), "/settings?google=failed");
  assert.equal(db.prepare("SELECT google_sub FROM users WHERE id = ?").get(user.id).google_sub, null);
  const linked = await request(linkedFlow.callback, `${linkedFlow.cookie}; ${current}`);
  assert.equal(linked.headers.get("Location"), "/settings?google=linked");
  assert.equal(db.prepare("SELECT google_sub FROM users WHERE id = ?").get(user.id).google_sub, "google-sub");
  fetch.restore();

  const returning = await start();
  exchange(t, returning);
  const response = await request(returning.callback, returning.cookie);
  assert.equal((await (await request("/me", session(response))).json()).user.id, user.id);
  assert.equal((await request("/login", "", credentials)).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usage WHERE kind = 'grant'").get().n, 1);
});

test("cancelled Google signup preserves the promo or referral code in the redirect", async (t) => {
  const { request, start } = setup(t);
  const flow = await start("?screen=signup&plan=pro&ref=INV-ABCD2345");
  const cancelled = await request(`/google/callback?error=access_denied&state=${flow.query.get("state")}`, flow.cookie);
  assert.equal(cancelled.status, 302);
  assert.equal(cancelled.headers.get("Location"), "/signup?plan=pro&ref=INV-ABCD2345&google=failed");
});
