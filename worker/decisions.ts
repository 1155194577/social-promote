import { Hono } from "hono";
import { platforms, type Platform } from "../shared/catalog";
import type { BanditsResponse, LeadSignals, Ticket, Triage, TriageResponse } from "../shared/decisions";
import { HttpError, int, json, now, str, type App } from "./core";
import { allocate, DEFAULT_THRESHOLD, HIGH_VALUE, scoreLead, triageTicket } from "./decision-models";

type Counts = { clicks: number; conversions: number };
type Bucket = Counts & { id: string };
const empty: Counts = { clicks: 0, conversions: 0 };
const tally = (row?: Counts) => row ? { clicks: row.clicks, conversions: row.conversions } : empty;
const windows = ["00:00–06:00", "06:00–12:00", "12:00–18:00", "18:00–24:00"];
const platformName = (id: string) => Object.hasOwn(platforms, id) ? platforms[id as Platform].name : id;

export const decisions = new Hono<App>();

decisions.get("/bandits", async (c) => {
  const db = c.env.DB;
  const owner = c.get("user").id;
  const requested = c.req.query("campaignId");
  const { results: campaigns } = await db.prepare("SELECT id, title FROM campaigns WHERE user_id = ? ORDER BY created_at DESC, id")
    .bind(owner).all<BanditsResponse["campaigns"][number]>();
  if (requested && !campaigns.some(({ id }) => id === requested)) throw new HttpError(404, "Campaign not found.");
  const campaignId = requested || campaigns[0]?.id || null;
  if (!campaignId) {
    return c.json({ campaigns, campaignId, experiments: [], platforms: allocate([]), windows: allocate([]), unattributedWindowClicks: 0 } satisfies BanditsResponse);
  }
  const counts = "COUNT(a.id) AS clicks, COUNT(v.click_id) AS conversions";
  const filters = "p.campaign_id = ? AND a.device IS NOT 'Bot'";
  const events = "FROM posts p JOIN clicks a ON a.post_id = p.id LEFT JOIN conversions v ON v.click_id = a.id";
  const [posts, tests, channels, times] = await db.batch<Bucket & { platform: string; postId: string; variant: string; experiment: number }>([
    db.prepare(`SELECT p.id, p.platform, e.post_id IS NOT NULL AS experiment FROM posts p
      LEFT JOIN experiments e ON e.post_id = p.id WHERE p.campaign_id = ? ORDER BY p.platform`).bind(campaignId),
    db.prepare(`SELECT p.id AS postId, a.variant, ${counts} ${events} JOIN experiments e ON e.post_id = p.id
      WHERE ${filters} AND a.created_at >= e.created_at GROUP BY p.id, a.variant`).bind(campaignId),
    db.prepare(`SELECT COALESCE(a.platform, p.platform) AS id, ${counts} ${events} WHERE ${filters} GROUP BY 1`).bind(campaignId),
    db.prepare(`SELECT CAST(CAST(strftime('%H', (
      SELECT s.published_at FROM publications s
      WHERE s.post_id = p.id AND s.variant = a.variant AND s.published_at <= unixepoch(a.created_at)
      ORDER BY s.published_at DESC LIMIT 1
    ), 'unixepoch') AS INTEGER) / 6 AS TEXT) AS id, ${counts} ${events} WHERE ${filters} GROUP BY 1`).bind(campaignId),
  ]);
  const experiments = posts.results.filter((post) => post.experiment).map(({ id, platform }) => ({
    postId: id, label: platformName(platform),
    bandit: allocate(["A", "B"].map((variant) => ({
      id: variant, label: `Variant ${variant}`, ...tally(tests.results.find((row) => row.postId === id && row.variant === variant)),
    }))),
  }));
  const eligible = [...new Set([...posts.results.map(({ platform }) => platform), ...channels.results.map(({ id }) => id)])].sort();
  return c.json({
    campaigns, campaignId, experiments,
    platforms: allocate(eligible.map((id) => ({ ...tally(channels.results.find((row) => row.id === id)), id, label: platformName(id) }))),
    windows: allocate(windows.map((label, i) => ({ ...tally(times.results.find((row) => row.id === String(i))), id: String(i), label }))),
    unattributedWindowClicks: times.results.find((row) => row.id === null)?.clicks ?? 0,
  } satisfies BanditsResponse);
});

decisions.get("/lead-scores", async (c) => {
  const owner = c.get("user").id;
  const { results } = await c.env.DB.prepare(`WITH leads AS (
    SELECT l.id, l.name, l.email, l.target_country AS targetCountry, l.deal_value AS dealValue,
      a.id AS clickId, a.visitor, p.campaign_id AS campaignId, cp.title AS campaign
    FROM decision_leads l LEFT JOIN clicks a ON a.id = l.click_id
    LEFT JOIN posts p ON p.id = a.post_id LEFT JOIN campaigns cp ON cp.id = p.campaign_id
    WHERE l.user_id = ?
  ), sessions AS (
    SELECT l.id, a.link_code, a.country, COALESCE(a.platform, p.platform) AS platform, unixepoch(a.created_at) AS visit,
      LAG(unixepoch(a.created_at)) OVER (PARTITION BY l.id ORDER BY a.created_at, a.id) AS previous,
      ROW_NUMBER() OVER (PARTITION BY l.id ORDER BY a.created_at DESC, a.id DESC) AS reversed
    FROM leads l JOIN clicks a ON l.visitor = a.visitor JOIN posts p ON p.id = a.post_id AND p.campaign_id = l.campaignId
    WHERE a.device IS NOT 'Bot'
    UNION ALL
    SELECT l.id, a.link_code, a.country, COALESCE(a.platform, p.platform), unixepoch(a.created_at), NULL, 1
    FROM leads l JOIN clicks a ON a.id = l.clickId JOIN posts p ON p.id = a.post_id WHERE l.visitor IS NULL AND a.device IS NOT 'Bot'
  ), attribution AS (
    SELECT id, COUNT(DISTINCT link_code) AS clickDepth, SUM(visit - previous >= 1800) AS repeatVisits,
      MAX(CASE WHEN reversed = 1 THEN country END) AS country, MAX(CASE WHEN reversed = 1 THEN platform END) AS platform,
      MAX(visit) AS lastVisitAt FROM sessions GROUP BY id
  ), evidence AS (
    SELECT p.campaign_id AS campaignId, COALESCE(a.platform, p.platform) AS platform,
      MIN(1.0, 5.0 * (COUNT(v.click_id) + 1) / (COUNT(*) + 10)) AS platformEvidence
    FROM (SELECT DISTINCT l.campaignId, b.platform FROM leads l JOIN attribution b ON b.id = l.id) eligible
    JOIN posts p ON p.campaign_id = eligible.campaignId JOIN clicks a ON a.post_id = p.id
    LEFT JOIN conversions v ON v.click_id = a.id WHERE a.device IS NOT 'Bot'
      AND COALESCE(a.platform, p.platform) = eligible.platform
    GROUP BY p.campaign_id, COALESCE(a.platform, p.platform) HAVING COUNT(*) >= 10
  )
  SELECT l.id, l.name, l.email, l.campaign, l.dealValue, l.targetCountry, b.country, b.platform, e.platformEvidence,
    COALESCE(b.clickDepth, 0) AS clickDepth, COALESCE(b.repeatVisits, 0) AS repeatVisits, b.lastVisitAt
  FROM leads l LEFT JOIN attribution b ON b.id = l.id
    LEFT JOIN evidence e ON e.campaignId = l.campaignId AND e.platform = b.platform`).bind(owner)
    .all<LeadSignals & { id: string; name: string; email: string; campaign: string | null }>();
  const time = now();
  const leads = results.map(({ id, name, email, campaign, ...signals }) => ({ id, name, email, campaign, signals, ...scoreLead(signals, time) }));
  leads.sort((a, b) => a.priority - b.priority || b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return c.json({ leads });
});

const deal = (value: unknown) => value === undefined ? 0 : int(value, 0, 100_000_000, "Deal value (USD)");
const country = (value: unknown) => {
  const code = str(value, 2, "target country", true).toUpperCase();
  if (code && !/^[A-Z]{2}$/.test(code)) throw new HttpError(400, "Use a two-letter country code.");
  return code || null;
};

decisions.post("/lead-scores", async (c) => {
  const owner = c.get("user").id;
  const db = c.env.DB;
  const data = await json(c);
  const name = str(data.name, 120, "name");
  const email = str(data.email, 254, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email.");
  const value = deal(data.dealValue);
  const targetCountry = country(data.targetCountry);
  const token = str(data.clickToken, 43, "click token", true);
  let clickId: number | null = null;
  if (token) {
    if (!/^[\w-]{43}$/.test(token)) throw new HttpError(400, "Enter a valid sp_click token.");
    clickId = await db.prepare(`SELECT a.id FROM clicks a JOIN posts p ON p.id = a.post_id
      JOIN campaigns cp ON cp.id = p.campaign_id WHERE a.event_token = ? AND cp.user_id = ? AND a.device IS NOT 'Bot'`)
      .bind(token, owner).first<number>("id");
    if (clickId === null) throw new HttpError(404, "Tracked click not found.");
  }
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO decision_leads (id, user_id, name, email, click_id, target_country, deal_value)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, email) DO NOTHING`).bind(id, owner, name, email, clickId, targetCountry, value).run();
  if (!result.meta.changes) throw new HttpError(409, "A lead with that email already exists.");
  return c.json({ id }, 201);
});

const getThreshold = async (db: D1Database, owner: string) =>
  await db.prepare("SELECT threshold FROM decision_settings WHERE user_id = ?").bind(owner).first<number>("threshold") ?? DEFAULT_THRESHOLD;

decisions.get("/triage", async (c) => {
  const db = c.env.DB;
  const owner = c.get("user").id;
  const [threshold, { results }] = await Promise.all([
    getThreshold(db, owner),
    db.prepare(`SELECT id, subject, message, deal_value AS dealValue, created_at AS createdAt, result
      FROM decision_tickets WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`).bind(owner)
      .all<Omit<Ticket, keyof Triage> & { result: string }>(),
  ]);
  return c.json({
    threshold, highValue: HIGH_VALUE, tickets: results.map(({ result, ...row }) => ({ ...row, ...JSON.parse(result) as Triage })),
  } satisfies TriageResponse);
});

decisions.patch("/triage", async (c) => {
  const { threshold } = await json(c);
  if (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < 0.5 || threshold > 1) {
    throw new HttpError(400, "FAQ confidence threshold must be between 0.5 and 1.");
  }
  await c.env.DB.prepare(`INSERT INTO decision_settings (user_id, threshold) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET threshold = excluded.threshold`).bind(c.get("user").id, threshold).run();
  return c.json({ threshold });
});

decisions.post("/triage", async (c) => {
  const db = c.env.DB;
  const owner = c.get("user").id;
  const data = await json(c);
  const id = crypto.randomUUID();
  const subject = str(data.subject, 160, "subject");
  const message = str(data.message, 4000, "customer message");
  const dealValue = deal(data.dealValue);
  const createdAt = now();
  const result = triageTicket(subject, message, dealValue, await getThreshold(db, owner));
  await db.prepare(`INSERT INTO decision_tickets (id, user_id, subject, message, deal_value, result, disposition, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, owner, subject, message, dealValue, JSON.stringify(result), result.disposition, createdAt).run();
  return c.json({ ticket: { id, subject, message, dealValue, createdAt, ...result } satisfies Ticket }, 201);
});
