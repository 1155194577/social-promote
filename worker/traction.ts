import { Hono } from "hono";
import { type App } from "./core";

export async function traction(db: D1Database, owner?: string) {
  const filter = owner ? " WHERE c.user_id = ?" : "";
  const bind = (sql: string) => owner ? db.prepare(sql).bind(owner) : db.prepare(sql);
  const base = " FROM clicks a JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id";
  const result = await db.batch<Record<string, unknown>>([
    bind("SELECT COUNT(*) AS clicks" + base + filter),
    bind("SELECT p.platform, COUNT(*) AS clicks" + base + filter + " GROUP BY p.platform ORDER BY clicks DESC, p.platform"),
    bind("SELECT a.referrer, COUNT(*) AS clicks" + base + filter + " GROUP BY a.referrer ORDER BY clicks DESC, a.referrer LIMIT 12"),
    bind("SELECT p.id, p.platform, p.hook, c.title, p.code, COUNT(*) AS clicks" + base + filter + " GROUP BY p.id ORDER BY clicks DESC, p.id LIMIT 12"),
    bind("SELECT date(a.created_at) AS date, COUNT(*) AS clicks" + base + filter + (owner ? " AND" : " WHERE") + " a.created_at >= date('now', '-13 days') GROUP BY date ORDER BY date"),
    bind("SELECT COUNT(*) AS campaigns FROM campaigns c" + filter),
  ]);
  return {
    clicks: Number(result[0].results[0].clicks),
    platforms: result[1].results,
    referrers: result[2].results,
    posts: result[3].results,
    timeline: result[4].results,
    campaigns: Number(result[5].results[0].campaigns),
  };
}

export const redirects = new Hono<App>();
redirects.get("/:code", async (c) => {
  const code = c.req.param("code");
  if (!/^[\w-]{12}$/.test(code)) return c.text("Link not found.", 404);
  const db = c.env.DB;
  const post = await db.prepare("SELECT p.id, p.platform, c.url, c.title FROM posts p JOIN campaigns c ON c.id = p.campaign_id WHERE p.code = ?").bind(code).first<{ id: string; platform: string; url: string; title: string }>();
  if (!post) return c.text("Link not found.", 404);
  const target = new URL(post.url);
  target.searchParams.set("utm_source", post.platform);
  target.searchParams.set("utm_medium", "social");
  target.searchParams.set("utm_campaign", post.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "product-launch");
  target.searchParams.set("utm_content", code);
  let referrer = "Direct / unknown";
  try {
    const url = new URL(c.req.header("Referer") || "");
    if (url.protocol === "https:" || url.protocol === "http:") referrer = url.hostname.toLowerCase();
  } catch { /* no valid referrer */ }
  if (c.req.method === "GET") await db.prepare("INSERT INTO clicks (post_id, referrer) VALUES (?, ?)").bind(post.id, referrer).run();
  c.header("Cache-Control", "no-store");
  return c.redirect(target.href, 302);
});
