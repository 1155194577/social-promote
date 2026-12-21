import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fetchPublicConnector } from "../vercel/connector-fetch.ts";
import { app } from "../worker/index.ts";
import { comfyOpenapiPath } from "../worker/comfyui.ts";
import { same, type Env } from "../worker/core.ts";
import { runEngagement } from "../worker/engagement.ts";
import { runEvergreen } from "../worker/evergreen.ts";
import { runQueue } from "../worker/social.ts";
import { createPostgresD1FromPool, createPostgresPool, postgresConnectionString } from "../vercel/postgres-d1.ts";
import { ensurePostgresSchema } from "../vercel/schema.ts";

type VercelEnv = Record<string, string | undefined>;
type VercelContext = { waitUntil?(promise: Promise<unknown>): void };
const requestContext = Symbol.for("@vercel/request-context");
const databases = new Map<string, D1Database>();
const unavailable = Response.json.bind(Response, { error: "The deployment database is not configured." }, { status: 503 });
const missingDatabase = (): never => { throw new Error("The deployment database is not configured."); };
const noDatabase: D1Database = {
  prepare: missingDatabase, batch: missingDatabase, exec: missingDatabase,
  dump: missingDatabase, withSession: missingDatabase,
};
const noAi: Env["AI"] = {
  async run(): Promise<never> { throw new Error("Workers AI is unavailable on Vercel."); },
};

export function createRateLimiter(now = () => performance.now()): RateLimit {
  type Window = { expires: number; count: number };
  const leadWindows = new Map<string, Window>();
  const authWindows = new Map<string, Window>();
  const period = 60_000;
  return {
    async limit({ key }) {
      const isLead = key.startsWith("lead:");
      const windows = isLead ? leadWindows : authWindows;
      const time = now();
      for (const [id, window] of windows) {
        if (window.expires > time) break;
        windows.delete(id);
      }
      const window = windows.get(key);
      if (!window) {
        if (windows.size >= 10_000) {
          if (isLead) return { success: false };
          const oldest = windows.keys().next().value;
          if (oldest !== undefined) windows.delete(oldest);
        }
        windows.set(key, { expires: time + period, count: 1 });
        return { success: true };
      }
      return { success: ++window.count <= 12 };
    },
  };
}

const authLimit = createRateLimiter();

export function createVercelEnv(envVars: VercelEnv = process.env): Env {
  const host = envVars.VERCEL_PROJECT_PRODUCTION_URL || envVars.VERCEL_URL;
  const connectionString = postgresConnectionString(envVars);
  let db = connectionString && databases.get(connectionString) || noDatabase;
  if (connectionString && db === noDatabase) {
    const pool = createPostgresPool(connectionString);
    db = createPostgresD1FromPool(pool, () => ensurePostgresSchema(pool));
    databases.set(connectionString, db);
  }
  return {
    ...envVars,
    DB: db, AI: noAi, AUTH_LIMIT: authLimit, RUNTIME: "vercel", DRAFT_PROVIDER: "fixtures", BRAND_PAGE_FETCH: false,
    CONNECTOR_FETCH: fetchPublicConnector,
    LOCAL_FIXTURES: envVars.LOCAL_FIXTURES ?? "true",
    SITE_URL: envVars.SITE_URL || (host ? `https://${host}` : "http://localhost:3000"),
  };
}

export async function handleVercelRequest(request: Request, envVars: VercelEnv = process.env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/cron") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    if (!envVars.CRON_SECRET || !same(request.headers.get("Authorization") ?? "", `Bearer ${envVars.CRON_SECRET}`)) {
      return new Response(null, { status: 401 });
    }
  }
  const env = createVercelEnv(envVars);
  if (env.DB === noDatabase && !["/api/health", "/openapi.json", comfyOpenapiPath].includes(pathname)) return unavailable();
  if (pathname === "/api/cron") {
    await Promise.all([runQueue(env), runEngagement(env), runEvergreen(env)]);
    return Response.json({ ok: true });
  }
  const context = (globalThis as { [requestContext]?: { get?(): VercelContext | undefined } })[requestContext]?.get?.();
  const pending: Promise<unknown>[] = [];
  const response = await app.fetch(request, env, {
    waitUntil(promise) {
      if (context?.waitUntil) context.waitUntil(promise);
      else pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  });
  if (pending.length) await Promise.allSettled(pending);
  return response;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const protocol = req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
    const url = new URL(req.url ?? "/", `${protocol}://${req.headers.host || "localhost"}`);
    const route = url.searchParams.get("__sp_route");
    if ((url.pathname === "/api/index" || url.pathname === "/api") && route && /^\/(?:(?:api|r|p|blog)(?:\/|$)|mcp$|openapi\.json$)/.test(route)) {
      url.pathname = route;
    }
    url.searchParams.delete("__sp_route");
    const method = req.method ?? "GET";
    const body = method === "GET" || method === "HEAD" ? null : Readable.toWeb(req);
    const init = { method, headers: req.headers as Record<string, string>, body: body as RequestInit["body"], duplex: "half" };
    const response = await handleVercelRequest(new Request(url, init));
    res.statusCode = response.status;
    response.headers.forEach((value, name) => { if (name !== "set-cookie") res.setHeader(name, value); });
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);
    if (response.body) await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res);
    else res.end();
  } catch (error) {
    console.error("Vercel request failed", error instanceof Error ? error.name : "UnknownError");
    if (res.headersSent) res.destroy();
    else {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Something went wrong. Try again shortly." }));
    }
  }
}
