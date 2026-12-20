import { Hono, type MiddlewareHandler } from "hono";
import { userColumns } from "./auth.ts";
import { hash, HttpError, json, str, token, type App, type User } from "./core.ts";

const prefix = "sp_live_";
const maxKeys = 20;
type KeyRow = { id: string; name: string; suffix: string; created_at: string };

function metadata({ id, name, suffix, created_at }: KeyRow) {
  return { id, name, masked: `${prefix}••••${suffix}`, createdAt: created_at.replace(" ", "T") + "Z" };
}

export const apiKeys = new Hono<App>();
apiKeys.get("/", async (c) => {
  const keys = await c.env.DB.prepare("SELECT id, name, suffix, created_at FROM agent_api_keys WHERE user_id = ? ORDER BY created_at DESC, rowid DESC")
    .bind(c.get("user").id).all<KeyRow>();
  return c.json({ keys: keys.results.map(metadata) });
});

apiKeys.post("/", async (c) => {
  const name = str((await json(c)).name, 80, "key name");
  const owner = c.get("user").id;
  const id = crypto.randomUUID();
  const value = prefix + token();
  const key = await c.env.DB.prepare(`INSERT INTO agent_api_keys (id, user_id, token_hash, name, suffix)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_api_keys WHERE user_id = ?) < ?
    RETURNING id, name, suffix, created_at`).bind(id, owner, await hash(value), name, value.slice(-4), owner, maxKeys).first<KeyRow>();
  if (!key) throw new HttpError(409, `Revoke an existing key before creating another (maximum ${maxKeys}).`);
  return c.json({ key: metadata(key), value }, 201);
});

apiKeys.delete("/:id", async (c) => {
  const result = await c.env.DB.prepare("DELETE FROM agent_api_keys WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("user").id).run();
  if (!result.meta.changes) throw new HttpError(404, "Key not found.");
  return c.json({ ok: true });
});

export const authenticateKey: MiddlewareHandler<App> = async (c, next) => {
  const value = c.req.header("Authorization")?.match(/^Bearer (sp_live_[\w-]{43})$/i)?.[1];
  const user = value ? await c.env.DB.prepare(`SELECT ${userColumns} FROM agent_api_keys k JOIN users u ON u.id = k.user_id WHERE k.token_hash = ?`)
    .bind(await hash(value)).first<User>() : null;
  if (!user) {
    c.header("WWW-Authenticate", 'Bearer realm="social-promote"');
    throw new HttpError(401, "A valid personal API key is required.");
  }
  c.set("user", user);
  await next();
};
