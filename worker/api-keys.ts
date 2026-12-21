import { Hono, type MiddlewareHandler } from "hono";
import { userColumns } from "./auth.ts";
import { hash, HttpError, json, str, token, type App, type User } from "./core.ts";

const maxKeys = 20;
type KeyRow = { id: string; name: string; suffix: string; created_at: string };
type Scope = "agent" | "comfyui";
const prefixes = { agent: "sp_live_", comfyui: "sp_comfy_" };

function metadata({ id, name, suffix, created_at }: KeyRow, prefix: string) {
  return { id, name, masked: `${prefix}••••${suffix}`, createdAt: created_at.replace(" ", "T") + "Z" };
}

function keyRoutes(scope: Scope) {
  const keys = new Hono<App>();
  const prefix = prefixes[scope];
  keys.get("/", async (c) => {
    const rows = await c.env.DB.prepare("SELECT id, name, suffix, created_at FROM agent_api_keys WHERE user_id = ? AND scope = ? ORDER BY created_at DESC, rowid DESC")
      .bind(c.get("user").id, scope).all<KeyRow>();
    return c.json({ keys: rows.results.map((row) => metadata(row, prefix)) });
  });

  keys.post("/", async (c) => {
    const name = str((await json(c)).name, 80, "key name");
    const owner = c.get("user").id;
    const id = crypto.randomUUID();
    const value = prefix + token();
    const key = await c.env.DB.prepare(`INSERT INTO agent_api_keys (id, user_id, token_hash, name, suffix, scope)
      SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_api_keys WHERE user_id = ? AND scope = ?) < ?
      RETURNING id, name, suffix, created_at`).bind(id, owner, await hash(value), name, value.slice(-4), scope, owner, scope, maxKeys).first<KeyRow>();
    if (!key) throw new HttpError(409, `Revoke an existing key before creating another (maximum ${maxKeys}).`);
    return c.json({ key: metadata(key, prefix), value }, 201);
  });

  keys.delete("/:id", async (c) => {
    const result = await c.env.DB.prepare("DELETE FROM agent_api_keys WHERE id = ? AND user_id = ? AND scope = ?")
      .bind(c.req.param("id"), c.get("user").id, scope).run();
    if (!result.meta.changes) throw new HttpError(404, "Key not found.");
    return c.json({ ok: true });
  });
  return keys;
}

function keyAuth(scope: Scope): MiddlewareHandler<App> {
  const pattern = new RegExp(`^Bearer (${prefixes[scope]}[\\w-]{43})$`, "i");
  return async (c, next) => {
    const value = c.req.header("Authorization")?.match(pattern)?.[1];
    const user = value ? await c.env.DB.prepare(`SELECT ${userColumns} FROM agent_api_keys k JOIN users u ON u.id = k.user_id WHERE k.token_hash = ? AND k.scope = ?`)
      .bind(await hash(value), scope).first<User>() : null;
    if (!user) {
      c.header("WWW-Authenticate", 'Bearer realm="social-promote"');
      throw new HttpError(401, "A valid personal API key is required.");
    }
    c.set("user", user);
    await next();
  };
}

export const apiKeys = keyRoutes("agent");
export const comfyKeys = keyRoutes("comfyui");
export const authenticateKey = keyAuth("agent");
export const authenticateComfyKey = keyAuth("comfyui");
