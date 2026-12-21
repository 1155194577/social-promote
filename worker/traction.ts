import { Hono } from "hono";
import { platformIds, type Platform } from "../shared/catalog.ts";
import { forwardTractionEvent, queueConnectorEvent } from "./connectors.ts";
import { hash, HttpError, json, token, type App, type Ctx } from "./core.ts";
import { readRequestText } from "./request-body.ts";
import { availableRepostLink } from "./repost-links.ts";
import { renderTractionReportPdf } from "./report-pdf.ts";

export async function traction(db: D1Database, owner?: string) {
  const filter = owner ? " WHERE c.user_id = ?" : "";
  const bind = (sql: string) => owner ? db.prepare(sql).bind(owner) : db.prepare(sql);
  const base = " FROM clicks a JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id";
  const result = await db.batch<Record<string, unknown>>([
    bind("SELECT COUNT(*) AS clicks, COUNT(DISTINCT a.visitor) AS visitors, COUNT(a.visitor) AS measured" + base + filter),
    bind("SELECT COALESCE(a.platform, p.platform) AS platform, COUNT(*) AS clicks" + base + filter + " GROUP BY 1 ORDER BY clicks DESC, 1"),
    bind("SELECT a.referrer, COUNT(*) AS clicks" + base + filter + " GROUP BY a.referrer ORDER BY clicks DESC, a.referrer LIMIT 12"),
    bind(`SELECT p.id, p.platform, a.variant, COALESCE(e.hook, p.hook) AS hook, c.title, COALESCE(e.code, p.code) AS code,
      COUNT(*) AS clicks${base} LEFT JOIN experiments e ON e.post_id = p.id AND a.variant = 'B'${filter}
      GROUP BY p.id, a.variant, e.hook, c.title, e.code ORDER BY clicks DESC, p.id, a.variant LIMIT 12`),
    bind("SELECT date(a.created_at) AS date, COUNT(*) AS clicks" + base + filter + (owner ? " AND" : " WHERE") + " a.created_at >= date('now', '-13 days') GROUP BY date ORDER BY date"),
    bind("SELECT COUNT(*) AS campaigns FROM campaigns c" + filter),
    ...["country", "device", "os", "browser"].map((column) => bind(`SELECT COALESCE(a.${column}, 'Unknown') AS label, COUNT(*) AS clicks` + base + filter + " GROUP BY 1 ORDER BY clicks DESC, 1 LIMIT 20")),
    bind("SELECT strftime('%Y-%m-%dT%H:00:00Z', a.created_at) AS date, COUNT(*) AS clicks" + base + filter + (owner ? " AND" : " WHERE") + " a.created_at >= strftime('%Y-%m-%d %H:00:00','now','-23 hours') GROUP BY date ORDER BY date"),
    bind("SELECT COUNT(*) AS conversions FROM conversions v JOIN clicks a ON a.id = v.click_id JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id" + filter),
  ]);
  return {
    clicks: Number(result[0].results[0].clicks),
    platforms: result[1].results,
    referrers: result[2].results,
    posts: result[3].results,
    timeline: result[4].results,
    campaigns: Number(result[5].results[0].campaigns),
    countries: result[6].results,
    devices: result[7].results,
    systems: result[8].results,
    browsers: result[9].results,
    hourly: result[10].results,
    conversions: Number(result[11].results[0].conversions),
    visitors: Number(result[0].results[0].visitors),
    repeats: Number(result[0].results[0].measured) - Number(result[0].results[0].visitors),
  };
}

const csv = (value: unknown) => {
  const text = String(value ?? "");
  return '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
};
export const analytics = new Hono<App>();
analytics.get("/", async (c) => c.json(await traction(c.env.DB, c.get("user").id)));
analytics.get("/export.csv", (c) => {
  const db = c.env.DB;
  const owner = c.get("user").id;
  const encoder = new TextEncoder();
  let cursor = 0;
  let started = false;
  const stream = new ReadableStream({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(encoder.encode("timestamp_utc,campaign,utm_campaign,utm_source,variant,utm_content,country,region,city,referrer,device,os,browser,returning_to_link,converted\r\n"));
      }
      const page = await db.prepare(`SELECT a.id, a.created_at, c.title, a.campaign_tag, COALESCE(a.platform, p.platform) AS platform,
        a.variant, COALESCE(a.link_code, p.code) AS code, a.country, a.region, a.city, a.referrer, a.device, a.os, a.browser,
        CASE WHEN a.visitor IS NOT NULL THEN EXISTS (SELECT 1 FROM clicks earlier WHERE earlier.post_id = a.post_id
          AND earlier.variant = a.variant AND earlier.visitor = a.visitor AND earlier.id < a.id) END AS repeat,
        v.click_id IS NOT NULL AS converted
        FROM clicks a JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id
        LEFT JOIN conversions v ON v.click_id = a.id WHERE c.user_id = ? AND a.id > ? ORDER BY a.id LIMIT 1000`)
        .bind(owner, cursor).all<Record<string, unknown>>();
      if (page.results.length) {
        const { id } = page.results.at(-1)!;
        cursor = Number(id);
        controller.enqueue(encoder.encode(page.results.map(({ id: _id, ...row }) => Object.values(row).map(csv).join(",") + "\r\n").join("")));
      }
      if (page.results.length < 1000) controller.close();
    },
  });
  return c.body(stream, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="traction.csv"' });
});

analytics.get("/export.pdf", async (c) => {
  const user = c.get("user");
  const [summary, eng] = await Promise.all([
    traction(c.env.DB, user.id),
    c.env.DB.prepare(`SELECT SUM(s.likes) AS likes, SUM(s.comments) AS comments, SUM(s.shares) AS shares,
      SUM(s.views) AS views, COUNT(*) AS publications
      FROM publications s JOIN posts p ON p.id = s.post_id JOIN campaigns c ON c.id = p.campaign_id
      WHERE c.user_id = ?`).bind(user.id).first<Record<string, unknown>>(),
  ]);
  const metric = (value: unknown) => value === null || value === undefined ? null : Number(value);
  const pdf = renderTractionReportPdf({
    accountEmail: user.email,
    generatedAt: new Date().toISOString(),
    campaigns: summary.campaigns,
    clicks: summary.clicks,
    visitors: summary.visitors,
    repeats: summary.repeats,
    conversions: summary.conversions,
    timeline: summary.timeline as { date: string; clicks: number }[],
    platforms: summary.platforms as { platform: string; clicks: number }[],
    countries: summary.countries as { label: string; clicks: number }[],
    devices: summary.devices as { label: string; clicks: number }[],
    systems: summary.systems as { label: string; clicks: number }[],
    browsers: summary.browsers as { label: string; clicks: number }[],
    referrers: summary.referrers as { referrer: string; clicks: number }[],
    posts: summary.posts as { title: string; hook: string; platform: string; variant: string; clicks: number }[],
    engagement: {
      likes: metric(eng?.likes),
      comments: metric(eng?.comments),
      shares: metric(eng?.shares),
      views: metric(eng?.views),
      publications: Number(eng?.publications ?? 0),
    },
  });
  return c.body(pdf, 200, { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="traction-report.pdf"' });
});

analytics.post("/conversion-key", async (c) => {
  const { campaignId } = await json(c);
  const campaign = await c.env.DB.prepare("SELECT id FROM campaigns WHERE id = ? AND user_id = ?")
    .bind(typeof campaignId === "string" ? campaignId : "", c.get("user").id).first();
  if (!campaign) throw new HttpError(404, "Campaign not found.");
  const key = token();
  await c.env.DB.prepare("INSERT INTO conversion_keys (campaign_id, secret) VALUES (?, ?) ON CONFLICT(campaign_id) DO UPDATE SET secret = excluded.secret")
    .bind(campaignId, await hash(key)).run();
  return c.json({ key });
});

function clientHints(ua: string, mobile: string | undefined) {
  const os = /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Android/i.test(ua) ? "Android" : /Windows/i.test(ua) ? "Windows" :
    /CrOS/i.test(ua) ? "ChromeOS" : /Macintosh|Mac OS/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "Unknown";
  const browser = /Edg(e|A|iOS)?\//i.test(ua) ? "Edge" : /OPR\/|Opera/i.test(ua) ? "Opera" :
    /Firefox\/|FxiOS\//i.test(ua) ? "Firefox" : /Chrome\/|CriOS\//i.test(ua) ? "Chrome" : /Safari\//i.test(ua) ? "Safari" : "Unknown";
  const device = /bot|crawler|spider|preview|slurp|facebookexternalhit/i.test(ua) ? "Bot" :
    /iPad|Tablet/i.test(ua) || os === "Android" && mobile !== "?1" && !/Mobile/i.test(ua) ? "Tablet" :
      mobile === "?1" || /Mobi|iPhone|iPod/i.test(ua) ? "Mobile" : os === "Unknown" ? "Unknown" : "Desktop";
  return { device, os, browser };
}

const clickToken = /^[\w-]{43}$/;
type ConversionClick = { id: number; user_id: string; campaign_id: string; platform: string; visitor: string | null; url: string };
const conversionClick = `SELECT a.id, c.user_id, c.id AS campaign_id, COALESCE(a.platform, p.platform) AS platform, a.visitor, c.url
  FROM clicks a JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id`;

function eventUrl(value: string) {
  const url = new URL(value);
  return url.origin + url.pathname;
}

function recordConversion(c: Ctx, found: ConversionClick, click: string, source: "pixel" | "webhook") {
  queueConnectorEvent(c, async () => forwardTractionEvent(c.env, found.user_id, {
    type: "conversion", id: `conversion:${await hash(click)}`, visitor: found.visitor ?? await hash(click),
    campaignId: found.campaign_id, platform: found.platform, sourceUrl: eventUrl(found.url), source,
  }));
}

export const redirects = new Hono<App>();
redirects.get("/conversion.gif", async (c) => {
  const value = c.req.query("click") ?? "";
  if (c.req.method === "GET" && clickToken.test(value)) {
    const db = c.env.DB;
    const result = await db.prepare("INSERT OR IGNORE INTO conversions (click_id, source) SELECT id, 'pixel' FROM clicks WHERE event_token = ?").bind(value).run();
    if (result.meta.changes) {
      const found = await db.prepare(`${conversionClick} WHERE a.event_token = ?`).bind(value).first<ConversionClick>();
      if (found) recordConversion(c, found, value, "pixel");
    }
  }
  return c.body(Uint8Array.from(atob("R0lGODlhAQABAIABAAAAAP///yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="), (v) => v.charCodeAt(0)),
    200, { "Content-Type": "image/gif", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
});
redirects.post("/conversion", async (c) => {
  const key = c.req.header("Authorization")?.match(/^Bearer ([\w-]{43})$/i)?.[1];
  if (!key) throw new HttpError(401, "A campaign conversion key is required.");
  const raw = await readRequestText(c.req.raw, 2048);
  const data = raw && await Promise.resolve().then(() => JSON.parse(raw) as { click?: unknown }).catch(() => null);
  if (!data || typeof data.click !== "string" || !clickToken.test(data.click)) throw new HttpError(400, "Send a valid click token.");
  const db = c.env.DB;
  const found = await db.prepare(`${conversionClick}
    JOIN conversion_keys k ON k.campaign_id = p.campaign_id WHERE a.event_token = ? AND k.secret = ?`)
    .bind(data.click, await hash(key)).first<ConversionClick>();
  if (found === null) throw new HttpError(404, "Click or campaign key not found.");
  const result = await db.prepare("INSERT OR IGNORE INTO conversions (click_id, source) VALUES (?, 'webhook')").bind(found.id).run();
  if (result.meta.changes) recordConversion(c, found, data.click, "webhook");
  return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
});
async function trackRedirect(c: Ctx) {
  const repost = c.req.param("repostId");
  const code = repost ?? c.req.param("code");
  if (!code || !(repost ? /^[a-f0-9-]{36}$/ : /^[\w-]{12}$/).test(code)) return c.text("Link not found.", 404);
  const db = c.env.DB;
  const source = repost ? db.prepare(`SELECT p.id, p.platform, c.id AS campaign_id, c.url, c.title, q.variant, c.user_id
    FROM queue q JOIN posts p ON p.id = q.post_id JOIN campaigns c ON c.id = p.campaign_id
    WHERE q.id = ? AND ${availableRepostLink}`).bind(code)
    : db.prepare(`SELECT p.id, p.platform, c.id AS campaign_id, c.url, c.title, 'A' AS variant, c.user_id
    FROM posts p JOIN campaigns c ON c.id = p.campaign_id WHERE p.code = ?
    UNION ALL SELECT p.id, p.platform, c.id, c.url, c.title, 'B', c.user_id FROM experiments e JOIN posts p ON p.id = e.post_id
    JOIN campaigns c ON c.id = p.campaign_id WHERE e.code = ?`).bind(code, code);
  const post = await source.first<{ id: string; campaign_id: string; user_id: string; platform: Platform; url: string; title: string; variant: "A" | "B" }>();
  if (!post) return c.text("Link not found.", 404);
  const target = new URL(post.url);
  const channel = c.req.query("utm_source")?.toLowerCase() as Platform | undefined;
  const platform = channel && platformIds.includes(channel) ? channel : post.platform;
  const campaignTag = post.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "product-launch";
  target.searchParams.set("utm_source", platform);
  target.searchParams.set("utm_medium", "social");
  target.searchParams.set("utm_campaign", campaignTag);
  target.searchParams.set("utm_content", code);
  let referrer = "Direct / unknown";
  try {
    const url = new URL(c.req.header("Referer") || "");
    if (url.protocol === "https:" || url.protocol === "http:") referrer = url.hostname.toLowerCase();
  } catch { /* no valid referrer */ }
  if (c.req.method === "GET") {
    const cf = c.req.raw.cf as IncomingRequestCfProperties | undefined;
    const geo = (value: unknown) => typeof value === "string" ? value.slice(0, 100) : null;
    const usesVercelGeo = !cf && c.env.RUNTIME === "vercel";
    const country = usesVercelGeo ? c.req.header("x-vercel-ip-country") : cf?.country;
    const region = usesVercelGeo ? c.req.header("x-vercel-ip-country-region") : cf?.region;
    let city = usesVercelGeo ? c.req.header("x-vercel-ip-city") : cf?.city;
    if (usesVercelGeo && city) {
      try { city = decodeURIComponent(city); } catch { /* Keep the original value if not valid percent encoding. */ }
    }
    const { device, os, browser } = clientHints(c.req.header("User-Agent") ?? "", c.req.header("Sec-CH-UA-Mobile"));
    const existing = c.req.header("Cookie")?.match(/(?:^|;\s*)sp_visit=([\w-]{43})(?:;|$)/)?.[1];
    const visit = device === "Bot" ? null : existing ?? token();
    const id = token();
    const visitor = visit ? await hash(visit) : null;
    await db.prepare(`INSERT INTO clicks
      (post_id, referrer, created_at, variant, link_code, platform, campaign_tag, country, region, city, device, os, browser, visitor, event_token, repost_job_id)
      VALUES (?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(post.id, referrer, post.variant, code, platform, campaignTag, geo(country), geo(region), geo(city), device, os, browser,
        visitor, id, repost ?? null).run();
    queueConnectorEvent(c, async () => {
      const eventId = await hash(id);
      await forwardTractionEvent(c.env, post.user_id, { type: "click", id: eventId, visitor: visitor ?? eventId,
        campaignId: post.campaign_id, platform, sourceUrl: eventUrl(post.url) });
    });
    if (visit && !existing) c.header("Set-Cookie", `sp_visit=${visit}; Path=/r; Max-Age=2592000; HttpOnly; SameSite=Lax${new URL(c.req.url).protocol === "https:" ? "; Secure" : ""}`);
    target.searchParams.set("sp_click", id);
  }
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(target.href, 302);
}

redirects.get("/evergreen/:repostId", trackRedirect);
redirects.get("/:code", trackRedirect);
