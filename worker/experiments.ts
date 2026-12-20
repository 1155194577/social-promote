import { Hono } from "hono";
import { findPost } from "./campaigns.ts";
import { HttpError, type App } from "./core.ts";
import { compareConversions } from "./experiment-math.ts";

type Sample = { clicks: number; visitors: number; converted: number };
const empty: Sample = { clicks: 0, visitors: 0, converted: 0 };
export const experiments = new Hono<App>();
experiments.get("/:id", async (c) => {
  const db = c.env.DB;
  const post = await findPost(db, c.req.param("id"), c.get("user").id);
  if (!post) throw new HttpError(404, "Post not found.");
  const start = await db.prepare("SELECT created_at FROM experiments WHERE post_id = ?")
    .bind(post.id).first<string>("created_at");
  if (!start) throw new HttpError(404, "Experiment not found.");
  const [counts, social, shared] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT a.variant, COUNT(*) AS clicks, COUNT(DISTINCT a.visitor) AS visitors,
      COUNT(DISTINCT CASE WHEN v.click_id IS NOT NULL THEN a.visitor END) AS converted
      FROM clicks a LEFT JOIN conversions v ON v.click_id = a.id
      WHERE a.post_id = ? AND a.created_at >= ? AND a.repost_job_id IS NULL GROUP BY a.variant`).bind(post.id, start),
    db.prepare(`SELECT variant, SUM(likes) AS likes, SUM(comments) AS comments, SUM(shares) AS shares, SUM(views) AS views
      FROM publications s WHERE s.post_id = ? AND NOT EXISTS (SELECT 1 FROM queue q WHERE q.id = s.id AND q.repost_hook IS NOT NULL) GROUP BY variant`).bind(post.id),
    db.prepare(`SELECT COUNT(*) AS overlap FROM (SELECT visitor FROM clicks WHERE post_id = ? AND created_at >= ? AND visitor IS NOT NULL AND repost_job_id IS NULL
      GROUP BY visitor HAVING COUNT(DISTINCT variant) > 1) AS shared_visitors`).bind(post.id, start),
  ]);
  const sample = (variant: string) => {
    const item = counts.results.find((item) => item.variant === variant);
    return item ? { clicks: Number(item.clicks), visitors: Number(item.visitors), converted: Number(item.converted) } : empty;
  };
  const metrics = (variant: string) => {
    const item = social.results.find((item) => item.variant === variant);
    return { likes: item?.likes ?? null, comments: item?.comments ?? null, shares: item?.shares ?? null, views: item?.views ?? null };
  };
  const a = sample("A");
  const b = sample("B");
  const overlap = Number(shared.results[0].overlap);
  const result = compareConversions(a.converted, a.visitors, b.converted, b.visitors);
  return c.json({
    a: { ...a, metrics: metrics("A") }, b: { ...b, metrics: metrics("B") }, startedAt: start, overlap,
    result: overlap ? { ...result, confidence: null, winner: null } : result,
  });
});
