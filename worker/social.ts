import { Hono } from "hono";
import twitterText from "twitter-text";
import { platformIds, type Platform } from "../shared/catalog.ts";
import { alternate, draft, findPost, type Post } from "./campaigns.ts";
import { b64, charge, hash, HttpError, json, now, site, token, unb64, usageFailure, type App, type Ctx, type Env } from "./core.ts";
import { pendingPage, recentActivity } from "./queue-list.ts";
import { needsRefresh } from "./credential-window.ts";
import { refreshCredential } from "./refresh-credential.ts";

type Provider = "x" | "linkedin" | "threads";
type Secret = { access: string; refresh?: string };
type Config = { authorize: string; exchange: string; scope: string; pkce?: boolean; basic?: boolean };
type Connection = { user_id: string; platform: Provider; account_id: string; token: string; expires_at: number };
type Queued = { id: string; user_id: string; post_id: string; variant: "A" | "B"; account_id: string; status: string; scheduled_at: number; external_id: string | null; error: string | null; repost_hook: string | null };
const providers: Record<Provider, Config> = {
  x: { authorize: "https://x.com/i/oauth2/authorize", exchange: "https://api.x.com/2/oauth2/token", scope: "tweet.read tweet.write users.read offline.access", pkce: true, basic: true },
  linkedin: { authorize: "https://www.linkedin.com/oauth/v2/authorization", exchange: "https://www.linkedin.com/oauth/v2/accessToken", scope: "openid profile w_member_social" },
  threads: { authorize: "https://threads.net/oauth/authorize", exchange: "https://graph.threads.net/oauth/access_token", scope: "threads_basic,threads_content_publish" },
};

function configuration(env: Env, platform: Platform) {
  if (!Object.hasOwn(providers, platform) || !env.SOCIAL_TOKEN_KEY) return null;
  const id = platform as Provider;
  const credentials = id === "x" ? [env.X_CLIENT_ID, env.X_CLIENT_SECRET]
    : id === "linkedin" ? [env.LINKEDIN_CLIENT_ID, env.LINKEDIN_CLIENT_SECRET]
    : [env.THREADS_CLIENT_ID, env.THREADS_CLIENT_SECRET];
  if (!credentials[0] || !credentials[1]) return null;
  return { ...providers[id], provider: id, client: credentials[0], secret: credentials[1] };
}
type Credentials = NonNullable<ReturnType<typeof configuration>>;
export const canReplyToX = (env: Env) => Boolean(configuration(env, "x"));
const callback = (origin: string, platform: Provider) => `${origin}/api/social/${platform}/callback`;

async function key(env: Env) {
  const bytes = Uint8Array.from(unb64(env.SOCIAL_TOKEN_KEY!));
  if (bytes.length !== 32) throw new Error("Invalid token storage key");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const context = (user: string, platform: Platform, account: string) => new TextEncoder().encode(`${user}:${platform}:${account}`);
export async function seal(env: Env, secret: Secret, user: string, platform: Platform, account: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context(user, platform, account) }, await key(env), new TextEncoder().encode(JSON.stringify(secret)));
  return `${b64(iv)}.${b64(new Uint8Array(data))}`;
}
async function open(env: Env, connection: Omit<Connection, "expires_at" | "platform"> & { platform: Platform }): Promise<Secret> {
  const [iv, data] = connection.token.split(".").map((part) => Uint8Array.from(unb64(part)));
  const decrypted = await crypto.subtle.decrypt({
    name: "AES-GCM", iv, additionalData: context(connection.user_id, connection.platform, connection.account_id),
  }, await key(env), data);
  return JSON.parse(new TextDecoder().decode(decrypted)) as Secret;
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Provider request failed (${response.status})`);
  return response;
}

async function exchange(config: Credentials, body: URLSearchParams, previousRefresh?: string) {
  const headers = new Headers({ "Content-Type": "application/x-www-form-urlencoded" });
  if (config.basic) headers.set("Authorization", `Basic ${btoa(`${encodeURIComponent(config.client)}:${encodeURIComponent(config.secret)}`)}`);
  else {
    body.set("client_id", config.client);
    body.set("client_secret", config.secret);
  }
  const data = await (await request(config.exchange, { method: "POST", headers, body })).json<{
    access_token?: string; refresh_token?: string; expires_in?: number; user_id?: string | number;
  }>();
  if (!data.access_token) throw new Error("No access token");
  return {
    secret: { access: data.access_token, refresh: data.refresh_token || previousRefresh },
    expiration: now() + (Number(data.expires_in) || (config.provider === "threads" ? 3600 : 7200)),
    userId: data.user_id,
  };
}

const bearer = (access: string) => ({ Authorization: `Bearer ${access}` });

async function activeCredential(env: Env, config: Credentials, connection: Connection) {
  const { access, refresh } = await open(env, connection);
  if (connection.expires_at > now() + 40) return access;
  if (!refresh) throw new Error("Connection expired");
  return refreshCredential(async () => {
    const replacement = await exchange(config, new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }), refresh);
    const sealed = await seal(env, replacement.secret, connection.user_id, config.provider, connection.account_id);
    const updated = await env.DB.prepare("UPDATE connections SET token = ?, expires_at = ? WHERE user_id = ? AND platform = ? AND token = ?")
      .bind(sealed, replacement.expiration, connection.user_id, config.provider, connection.token).run();
    return updated.meta.changes ? replacement.secret.access : null;
  }, async () => {
    const latest = await env.DB.prepare("SELECT * FROM connections WHERE user_id = ? AND platform = ? AND account_id = ? AND token <> ? AND expires_at > ?")
      .bind(connection.user_id, config.provider, connection.account_id, connection.token, now() + 40).first<Connection>();
    return latest ? (await open(env, latest)).access : null;
  });
}

export async function engagementCredential(env: Env, platform: Platform, user: string, account: string | null) {
  if (!env.SOCIAL_TOKEN_KEY) return null;
  const credentials = await env.DB.prepare("SELECT token FROM analytics_connections WHERE user_id = ? AND platform = ?")
    .bind(user, platform).first<string>("token");
  if (credentials) return (await open(env, { user_id: user, platform, account_id: "analytics", token: credentials })).access;
  const config = configuration(env, platform);
  if (!config) return null;
  const connection = await env.DB.prepare("SELECT * FROM connections WHERE user_id = ? AND platform = ? AND (CAST(? AS TEXT) IS NULL OR account_id = ?)")
    .bind(user, platform, account, account).first<Connection>();
  return connection ? activeCredential(env, config, connection) : null;
}
async function identify(provider: Provider, access: string, threadsId?: string | number) {
  if (provider === "threads" && threadsId) return String(threadsId);
  const endpoint = {
    x: "https://api.x.com/2/users/me",
    linkedin: "https://api.linkedin.com/v2/userinfo",
    threads: "https://graph.threads.net/v1.0/me?fields=id",
  }[provider];
  const data = await (await request(endpoint, { headers: bearer(access) })).json<{ id?: string; sub?: string; data?: { id?: string } }>();
  const id = data.data?.id ?? data.sub ?? data.id;
  if (!id) throw new Error("Account identification failed");
  return id;
}

export const social = new Hono<App>();
social.get("/", async (c) => {
  const found = (await c.env.DB.prepare("SELECT platform, expires_at FROM connections WHERE user_id = ?").bind(c.get("user").id).all<{ platform: Platform; expires_at: number }>()).results;
  return c.json({ platforms: platformIds.map((platform) => {
    const connection = found.find((row) => row.platform === platform);
    return { platform, supported: Boolean(configuration(c.env, platform)), connected: Boolean(connection), expiresAt: connection?.expires_at };
  }) });
});

social.post("/:platform/connect", async (c) => {
  const config = configuration(c.env, c.req.param("platform") as Platform);
  if (!config) throw new HttpError(409, "This channel is available as a copy pack.");
  const state = token();
  const verifier = config.pkce ? token(48) : "";
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now()),
    db.prepare("INSERT INTO oauth_states (state_hash, user_id, platform, verifier, expires_at) VALUES (?, ?, ?, ?, ?)").bind(await hash(state), c.get("user").id, config.provider, verifier, now() + 600),
  ]);
  const url = new URL(config.authorize);
  for (const [k, v] of Object.entries({ client_id: config.client, redirect_uri: callback(site(c), config.provider), state, response_type: "code", scope: config.scope })) url.searchParams.set(k, v);
  if (config.pkce) {
    url.searchParams.set("code_challenge", await hash(verifier));
    url.searchParams.set("code_challenge_method", "S256");
  }
  return c.json({ url: url.href });
});

social.get("/:platform/callback", async (c) => {
  const config = configuration(c.env, c.req.param("platform") as Platform);
  const state = c.req.query("state");
  const code = c.req.query("code");
  const finish = (outcome: "connected" | "failed") => c.redirect(`${site(c)}/connections?oauth=${outcome}`, 303);
  if (!config || !state || !/^[\w-]{43}$/.test(state)) return finish("failed");
  const user = c.get("user");
  const db = c.env.DB;
  const entry = await db.prepare("DELETE FROM oauth_states WHERE state_hash = ? AND user_id = ? AND platform = ? AND expires_at > ? RETURNING verifier")
    .bind(await hash(state), user.id, config.provider, now()).first<{ verifier: string }>();
  if (!entry || !code) return finish("failed");
  try {
    const body = new URLSearchParams({ grant_type: "authorization_code", redirect_uri: callback(site(c), config.provider), code });
    if (config.pkce) body.set("code_verifier", entry.verifier);
    let result = await exchange(config, body);
    if (config.provider === "threads") {
      const long = new URL("https://graph.threads.net/access_token");
      long.search = new URLSearchParams({ grant_type: "th_exchange_token", client_secret: config.secret, access_token: result.secret.access }).toString();
      const data = await (await request(long.href)).json<{ access_token?: string; expires_in?: number }>();
      if (!data.access_token || !data.expires_in) throw new Error("No long-lived token");
      result = { ...result, secret: { access: data.access_token, refresh: undefined }, expiration: now() + data.expires_in };
    }
    const account = await identify(config.provider, result.secret.access, result.userId);
    await db.prepare("INSERT INTO connections (user_id, platform, account_id, token, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, platform) DO UPDATE SET account_id = excluded.account_id, token = excluded.token, expires_at = excluded.expires_at")
      .bind(user.id, config.provider, account, await seal(c.env, result.secret, user.id, config.provider, account), result.expiration).run();
    return finish("connected");
  } catch {
    return finish("failed");
  }
});

social.delete("/:platform/connection", async (c) => {
  const user = c.get("user");
  const platform = c.req.param("platform");
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM connections WHERE user_id = ? AND platform = ?").bind(user.id, platform),
    db.prepare("UPDATE queue SET status = 'cancelled', error = 'Account disconnected' WHERE user_id = ? AND status = 'queued' AND post_id IN (SELECT id FROM posts WHERE platform = ?)").bind(user.id, platform),
  ]);
  return c.json({ ok: true });
});

social.get("/queue", async (c) => {
  const after = c.req.query("after");
  const cursor = after?.match(/^(\d{1,12}):([\da-f-]{36})$/i);
  if (after && !cursor) throw new HttpError(400, "Invalid queue page.");
  const user = c.get("user").id;
  const db = c.env.DB;
  const [pending, history] = await db.batch<Queued>([
    db.prepare(pendingPage).bind(user, Number(cursor?.[1] ?? 0), cursor?.[2] ?? ""),
    db.prepare(recentActivity).bind(user),
  ]);
  const visible = pending.results.slice(0, 100);
  const last = visible.at(-1);
  return c.json({
    queue: [...visible, ...history.results],
    next: last && pending.results.length > 100 ? `${last.scheduled_at}:${last.id}` : null,
  });
});

export async function schedulePost(c: Ctx, data: Record<string, unknown>) {
  const user = c.get("user");
  const db = c.env.DB;
  const timestamp = data.scheduledAt === undefined ? now() : typeof data.scheduledAt === "string" ? Math.floor(new Date(data.scheduledAt).getTime() / 1000) : NaN;
  if (!Number.isFinite(timestamp) || timestamp < now() - 60 || timestamp > now() + 90 * 86400) throw new HttpError(400, "Schedule within the next 90 days.");
  const post = await findPost(db, data.postId, user.id);
  if (!post) throw new HttpError(404, "Post not found.");
  const variant = data.variant ?? "A";
  if (variant !== "A" && (variant !== "B" || !await alternate(db, post))) throw new HttpError(400, "Variant not found.");
  const connection = await publishingAccount(c.env, user.id, post.platform, timestamp);
  const id = crypto.randomUUID();
  try {
    await db.batch([
      charge(db, user.id, "publishing", id),
      db.prepare("INSERT INTO queue (id, user_id, post_id, variant, account_id, scheduled_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, user.id, post.id, variant, connection.account_id, timestamp),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint failed: queue.user_id, queue.post_id")) throw new HttpError(409, "This post is already queued.");
    usageFailure(error);
  }
  if (timestamp <= now()) c.executionCtx.waitUntil(processJob(c.env, id));
  return { id, status: "queued", scheduledAt: timestamp };
}

export async function publishingAccount(env: Env, owner: string, platform: Platform, timestamp: number) {
  if (!configuration(env, platform)) throw new HttpError(409, "Use the copy pack to publish this channel.");
  const connection = await env.DB.prepare("SELECT * FROM connections WHERE user_id = ? AND platform = ?").bind(owner, platform).first<Connection>();
  if (!connection) throw new HttpError(409, "Connect this account before publishing.");
  if (needsRefresh(connection.expires_at, timestamp, now())) {
    const refresh = connection.platform === "x" && (await open(env, connection).catch(() => null))?.refresh;
    if (!refresh) throw new HttpError(409, "This connection expires before publishing. Reconnect or choose an earlier time.");
  }
  return connection;
}

social.post("/queue", async (c) => c.json(await schedulePost(c, await json(c)), 202));

social.delete("/queue/:id", async (c) => {
  const db = c.env.DB;
  const result = await db.prepare("UPDATE queue SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'queued'").bind(c.req.param("id"), c.get("user").id).run();
  if (!result.meta.changes) throw new HttpError(409, "Only queued posts can be cancelled.");
  return c.json({ ok: true });
});

async function publish(platform: Provider, account: string, access: string, text: string, replyTo?: string) {
  if (platform === "x") {
    const data = await (await request("https://api.x.com/2/tweets", {
      method: "POST", headers: { ...bearer(access), "Content-Type": "application/json" },
      body: JSON.stringify({ text, ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}) }),
    })).json<{ data?: { id: string } }>();
    if (!data.data?.id) throw new Error("No published post ID");
    return data.data.id;
  }
  if (platform === "linkedin") {
    const result = await request("https://api.linkedin.com/v2/ugcPosts", {
      method: "POST", headers: { ...bearer(access), "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
      body: JSON.stringify({
        author: `urn:li:person:${account}`, lifecycleState: "PUBLISHED",
        specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text }, shareMediaCategory: "NONE" } },
        visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
      }),
    });
    return result.headers.get("x-restli-id") || "";
  }
  const base = `https://graph.threads.net/v1.0/${encodeURIComponent(account)}`;
  const post = (path: string, body: URLSearchParams) => request(base + path, { method: "POST", headers: bearer(access), body });
  const container = await (await post("/threads", new URLSearchParams({ media_type: "TEXT", text }))).json<{ id?: string }>();
  if (!container.id) throw new Error("No Threads container");
  const result = await (await post("/threads_publish", new URLSearchParams({ creation_id: container.id }))).json<{ id?: string }>();
  if (!result.id) throw new Error("No Threads post ID");
  return result.id;
}

export async function replyToX(env: Env, owner: string, account: string, comment: string, text: string, claim: () => Promise<void>) {
  if (!twitterText.parseTweet(text).valid) throw new HttpError(400, "This reply exceeds X’s text limits.");
  const config = configuration(env, "x");
  const connection = config && await env.DB.prepare("SELECT * FROM connections WHERE user_id = ? AND platform = 'x' AND account_id = ?")
    .bind(owner, account).first<Connection>();
  if (!config || !connection) throw new HttpError(409, "Reconnect the original X account or copy the reply.");
  const access = await activeCredential(env, config, connection).catch(() => null);
  if (!access) throw new HttpError(409, "Reconnect the original X account or copy the reply.");
  await claim();
  try {
    await publish("x", account, access, text, comment);
  } catch {
    throw new HttpError(502, "Delivery was not confirmed. Check X before sending again.");
  }
}

async function processJob(env: Env, id: string) {
  const db = env.DB;
  const job = await db.prepare("UPDATE queue SET status = 'processing', started_at = ? WHERE id = ? AND status = 'queued' AND scheduled_at <= ? RETURNING *")
    .bind(now(), id, now()).first<Queued>();
  if (!job) return;
  let error = "Publish failed. Check the social account before retrying.";
  let externalId: string;
  try {
    const original = await db.prepare("SELECT * FROM posts WHERE id = ?").bind(job.post_id).first<Post>();
    const post = original && job.variant === "B" ? await alternate(db, original) : original;
    const config = post && configuration(env, post.platform);
    const connection = config && await db.prepare("SELECT * FROM connections WHERE user_id = ? AND platform = ? AND account_id = ?").bind(job.user_id, config.provider, job.account_id).first<Connection>();
    if (!post || !connection || !config) {
      error = "The original account is not connected.";
      throw new Error(error);
    }
    if (connection.expires_at <= now() + 40) error = "Connection expired. Reconnect and try again.";
    const access = await activeCredential(env, config, connection);
    error = "Publish failed. Check the social account before retrying.";
    const copy = job.repost_hook
      ? draft({ ...post, hook: job.repost_hook }, env.SITE_URL, `${env.SITE_URL}/r/evergreen/${job.id}`).copy
      : draft(post, env.SITE_URL).copy;
    externalId = await publish(config.provider, job.account_id, access, copy);
  } catch {
    await db.prepare("UPDATE queue SET status = 'failed', error = ? WHERE id = ? AND status = 'processing'").bind(error, id).run();
    return;
  }
  await db.batch([
    db.prepare("UPDATE queue SET status = 'published', external_id = ? WHERE id = ? AND status = 'processing'").bind(externalId, id),
    db.prepare(`INSERT OR IGNORE INTO publications (id, post_id, variant, external_id, oauth_account, published_at)
      SELECT id, post_id, variant, external_id, account_id, unixepoch() FROM queue WHERE id = ? AND status = 'published'`).bind(id),
  ]);
}

export async function runQueue(env: Env) {
  const time = now();
  const db = env.DB;
  await db.prepare("UPDATE queue SET status = 'failed', error = 'Delivery unconfirmed. Check the social account before retrying.' WHERE status = 'processing' AND started_at < ?").bind(time - 600).run();
  const jobs = (await db.prepare("SELECT id FROM queue WHERE status = 'queued' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 10").bind(time).all<{ id: string }>()).results;
  for (const job of jobs) await processJob(env, job.id);
}
