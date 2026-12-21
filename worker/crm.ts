import { Hono } from "hono";
import { cors } from "hono/cors";
import { forwardLeadCapture, queueConnectorEvent } from "./connectors.ts";
import { clientIp, HttpError, json, str, type App, type Ctx } from "./core.ts";
import { readRequestText } from "./request-body.ts";
import { availableRepostLink } from "./repost-links.ts";

const stages = ["new", "contacted", "qualified", "won", "lost"] as const;
type Stage = typeof stages[number];
type Attribution = {
  click_id: number | null; post_id: string | null; platform: string | null;
  variant: "A" | "B" | null; utm_content: string | null; country: string | null;
};
type Campaign = { id: string; title: string; user_id: string };
type PipelineItem = Attribution & {
  id: string; lead_id: string; title: string; stage: Stage; value_cents: number; currency: string;
  notes: string; closed_at: string | null; created_at: string; updated_at: string;
  name: string; email: string; company: string; lead_notes: string; lead_created_at: string;
  source: "form" | "webhook" | "manual"; campaign_id: string | null; campaign_title: string | null;
  post_hook: string | null; post_code: string | null;
};
type Money = { currency: string; openPipelineCents: number; wonRevenueCents: number };
type Bucket = { key: string; label: string; leads: Set<string>; money: Map<string, Money> };

const leadFields = "id, campaign_id, post_id, click_id, name, email, company, platform, variant, utm_content, country, target_country, source, notes, created_at, updated_at";
const dealFields = "id, lead_id, title, stage, value_cents, currency, notes, closed_at, created_at, updated_at";
const optionalText = (value: unknown, max: number, field: string) =>
  str(typeof value === "string" ? value.trim() : value, max, field, true);
const emailAddress = (value: unknown) => {
  const email = str(value, 254, "email");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  return email;
};
const currencyCode = (value: unknown) => {
  if (typeof value !== "string" || !/^[A-Z]{3}$/i.test(value.trim())) throw new HttpError(400, "Enter a three-letter currency code.");
  return value.trim().toUpperCase();
};

function valueCents(data: Record<string, unknown>) {
  if (data.valueCents === undefined && data.value === undefined) return null;
  if (data.valueCents !== undefined) {
    if (typeof data.valueCents === "number" && Number.isSafeInteger(data.valueCents) && data.valueCents >= 0) return data.valueCents;
  } else {
    const value = data.value;
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (/^\d+(?:\.\d{1,2})?$/.test(text)) {
      const [whole, fraction = ""] = text.split(".");
      const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
      if (Number.isSafeInteger(cents)) return cents;
    }
  }
  throw new HttpError(400, "Enter a non-negative deal value with at most two decimal places.");
}

const hint = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) || null : null;
const countryCode = (value: unknown) =>
  typeof value === "string" && /^(?:[A-Z]{2}|T1)$/i.test(value.trim()) ? value.trim().toUpperCase() : null;
function targetCountry(value: unknown) {
  const code = optionalText(value, 2, "target country").toUpperCase();
  if (code && !/^[A-Z]{2}$/.test(code)) throw new HttpError(400, "Use a two-letter target country code.");
  return code || null;
}

async function attribute(c: Ctx, data: Record<string, unknown>, campaign: Campaign | null, manual: boolean):
  Promise<Attribution & Pick<PipelineItem, "campaign_id" | "campaign_title">> {
  const db = c.env.DB;
  const input = (key: string) => data[key] ?? c.req.query(key);
  const country = manual ? countryCode(data.country) : countryCode(c.req.raw.cf?.country);
  const content = hint(input("utm_content"), 160);
  const manualInput = manual ? input("clickToken") : undefined;
  const manualToken = typeof manualInput === "string" ? manualInput.trim() : "";
  if ((manualInput !== undefined && typeof manualInput !== "string") || (manualToken && !/^[\w-]{43}$/.test(manualToken))) {
    throw new HttpError(400, "Enter a valid tracked click token, or leave it blank.");
  }
  if (manualToken && !campaign) throw new HttpError(400, "Select the campaign for this tracked click token.");
  const token = manualToken || [input("sp_click"), input("clickToken"), input("clickId")]
    .find((value): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value));
  const id = input("clickId");
  const numericId = typeof id === "number" || typeof id === "string" && /^\d+$/.test(id) ? Number(id) : null;
  const lookupId = manual && numericId !== null && Number.isSafeInteger(numericId) && numericId > 0 ? numericId : null;
  if (campaign && (token || lookupId !== null)) {
    const click = await db.prepare(`SELECT a.id AS click_id, p.id AS post_id, COALESCE(a.platform, p.platform) AS platform,
      a.variant, COALESCE(a.link_code, p.code) AS utm_content, COALESCE(a.country, ?) AS country,
      c.id AS campaign_id, c.title AS campaign_title
      FROM clicks a JOIN posts p ON p.id = a.post_id JOIN campaigns c ON c.id = p.campaign_id
      WHERE c.user_id = ? AND ${token ? "a.event_token" : "a.id"} = ?
      ${manualToken ? "AND c.id = ? AND COALESCE(a.device, '') <> 'Bot'" : ""}`)
      .bind(country, campaign.user_id, token ?? lookupId, ...(manualToken ? [campaign.id] : []))
      .first<Attribution & Pick<PipelineItem, "campaign_id" | "campaign_title">>();
    if (click) return click;
    if (manualToken) throw new HttpError(400, "Tracked click token not found for the selected campaign. Check the token or leave it blank.");
  }
  const platform = (hint(input("utm_source"), 80) ?? hint(input("platform"), 80))?.toLowerCase() ?? null;
  if (campaign && content) {
    const post = await db.prepare(`SELECT p.id AS post_id, p.platform, 'A' AS variant, c.id AS campaign_id, c.title AS campaign_title
      FROM posts p JOIN campaigns c ON c.id = p.campaign_id WHERE c.user_id = ? AND p.code = ?
      UNION ALL SELECT p.id, p.platform, 'B', c.id, c.title FROM experiments e JOIN posts p ON p.id = e.post_id
      JOIN campaigns c ON c.id = p.campaign_id WHERE c.user_id = ? AND e.code = ?
      UNION ALL SELECT p.id, p.platform, q.variant, c.id, c.title FROM queue q JOIN posts p ON p.id = q.post_id
      JOIN campaigns c ON c.id = p.campaign_id WHERE c.user_id = ? AND q.id = ? AND ${availableRepostLink}`)
      .bind(campaign.user_id, content, campaign.user_id, content, campaign.user_id, content)
      .first<Pick<PipelineItem, "post_id" | "platform" | "variant" | "campaign_id" | "campaign_title">>();
    if (post) return { ...post, platform: platform ?? post.platform, click_id: null, utm_content: content, country };
  }
  const variant = input("variant");
  return {
    click_id: null, post_id: null, platform, campaign_id: campaign?.id ?? null, campaign_title: campaign?.title ?? null,
    variant: variant === "A" || variant === "B" ? variant : null, utm_content: content, country,
  };
}

async function createLead(c: Ctx, data: Record<string, unknown>, campaign: Campaign | null,
  ownerId: string, source: PipelineItem["source"]) {
  const name = str(data.name, 120, "name");
  const email = emailAddress(data.email);
  const company = optionalText(data.company, 160, "company");
  const notes = optionalText(data.notes, 3000, "notes");
  const dealNotes = optionalText(data.dealNotes, 3000, "deal notes");
  const manual = source === "manual";
  const cents = manual ? valueCents(data) ?? 0 : 0;
  const currency = manual && data.currency !== undefined ? currencyCode(data.currency) : "USD";
  const dealTitle = optionalText(data.title, 250, "deal title");
  const a = await attribute(c, data, campaign, manual);
  const title = dealTitle || (a.campaign_title ? `${name} — ${a.campaign_title}` : name);
  const leadId = crypto.randomUUID();
  const db = c.env.DB;
  const [lead, deal] = await db.batch([
    db.prepare(`INSERT INTO leads
      (id, user_id, campaign_id, post_id, click_id, name, email, company, platform, variant, utm_content, country, target_country, source, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${leadFields}`)
      .bind(leadId, ownerId, a.campaign_id, a.post_id, a.click_id, name, email, company, a.platform, a.variant, a.utm_content, a.country,
        manual ? targetCountry(data.targetCountry) : null, source, notes),
    db.prepare(`INSERT INTO deals (id, lead_id, user_id, title, value_cents, currency, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${dealFields}`)
      .bind(crypto.randomUUID(), leadId, ownerId, title, cents, currency, dealNotes),
  ]);
  const campaignId = a.campaign_id;
  if (!manual && campaignId) queueConnectorEvent(c, () =>
    forwardLeadCapture(c.env, ownerId, { id: leadId, campaignId, name, email, company }));
  return c.json({ lead: lead.results[0], deal: deal.results[0] }, 201);
}

export const publicLeads = new Hono<App>();
publicLeads.use("*", cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["Content-Type"] }));
publicLeads.get("/:campaignId/form", async (c) => {
  const campaign = await c.env.DB.prepare("SELECT id FROM campaigns WHERE id = ?").bind(c.req.param("campaignId")).first();
  if (!campaign) throw new HttpError(404, "Campaign not found.");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'");
  return c.html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get in touch</title><style>
body{font:16px system-ui,sans-serif;color:#172039;margin:0;padding:1rem}form{display:grid;gap:.8rem;max-width:30rem;margin:auto}
label{display:grid;gap:.25rem}input,textarea,button{font:inherit;padding:.6rem;border:1px solid #8791a5;border-radius:.45rem}
button{background:#5940d2;color:white;border:0;cursor:pointer}h1,p{margin:0}
</style></head><body>
<form action="../${encodeURIComponent(c.req.param("campaignId"))}" method="post">
  <h1>Get in touch</h1>
  <label>Name <input name="name" autocomplete="name" maxlength="120" required></label>
  <label>Email <input name="email" type="email" autocomplete="email" maxlength="254" required></label>
  <label>Company <input name="company" autocomplete="organization" maxlength="160"></label>
  <label>Message <textarea name="notes" rows="3" maxlength="3000"></textarea></label>
  <button type="submit">Send</button><p role="status" aria-live="polite"></p>
</form><script>
const form = document.querySelector('form');
const status = form.querySelector('[role=status]');
const button = form.querySelector('button');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = new URLSearchParams(new FormData(form));
  const query = new URLSearchParams(location.search);
  for (const key of ['utm_source', 'utm_content', 'sp_click', 'variant']) {
    if (query.has(key)) body.set(key, query.get(key));
  }
  button.disabled = true;
  status.textContent = '';
  try {
    const response = await fetch(form.action, { method: 'POST', body, credentials: 'omit' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.reset();
    status.textContent = 'Thanks! Your message has been sent.';
  } catch (error) {
    status.textContent = error.message || 'Could not send your message. Try again.';
  } finally { button.disabled = false; }
});
</script></body></html>`);
});
publicLeads.post("/:campaignId", async (c) => {
  const campaignId = c.req.param("campaignId");
  const ip = clientIp(c) ?? "unknown";
  if (c.env.AUTH_LIMIT && !(await c.env.AUTH_LIMIT.limit({ key: `lead:${campaignId}:${ip}` })).success) {
    throw new HttpError(429, "Too many lead submissions. Try again in a minute.");
  }
  const campaign = await c.env.DB.prepare("SELECT id, title, user_id FROM campaigns WHERE id = ?")
    .bind(campaignId).first<Campaign>();
  if (!campaign) throw new HttpError(404, "Campaign not found.");
  const contentType = c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (contentType === "application/json") return createLead(c, await json(c), campaign, campaign.user_id, "webhook");
  if (contentType !== "application/x-www-form-urlencoded") throw new HttpError(400, "Send JSON or form data.");
  const raw = await readRequestText(c.req.raw, 65536);
  if (raw === null) throw new HttpError(400, "Request too large.");
  return createLead(c, Object.fromEntries(new URLSearchParams(raw)), campaign, campaign.user_id, "form");
});

function summarize(items: PipelineItem[], totalLeads: number) {
  const byStage = { new: 0, contacted: 0, qualified: 0, won: 0, lost: 0 };
  const totals = new Map<string, Money>();
  const byPlatform = new Map<string, Bucket>();
  const byPost = new Map<string, Bucket>();
  const byCountry = new Map<string, Bucket>();
  const addMoney = (map: Map<string, Money>, item: PipelineItem) => {
    const money = map.get(item.currency) ?? { currency: item.currency, openPipelineCents: 0, wonRevenueCents: 0 };
    if (item.stage === "won") money.wonRevenueCents += item.value_cents;
    else if (item.stage !== "lost") money.openPipelineCents += item.value_cents;
    map.set(item.currency, money);
  };
  const addBucket = (map: Map<string, Bucket>, key: string, label: string, item: PipelineItem) => {
    const bucket = map.get(key) ?? { key, label, leads: new Set<string>(), money: new Map<string, Money>() };
    bucket.leads.add(item.lead_id);
    addMoney(bucket.money, item);
    map.set(key, bucket);
  };
  const moneySummary = (money: Map<string, Money>) => {
    const byCurrency = [...money.values()].sort((a, b) => a.currency.localeCompare(b.currency));
    return {
      openPipelineCents: byCurrency.length > 1 ? null : byCurrency[0]?.openPipelineCents ?? 0,
      wonRevenueCents: byCurrency.length > 1 ? null : byCurrency[0]?.wonRevenueCents ?? 0,
      byCurrency,
    };
  };
  const breakdown = (map: Map<string, Bucket>) => [...map.values()]
    .map(({ key, label, leads, money }) => ({ key, label, leads: leads.size, ...moneySummary(money) }))
    .sort((a, b) => b.leads - a.leads || a.label.localeCompare(b.label));
  for (const item of items) {
    byStage[item.stage]++;
    addMoney(totals, item);
    addBucket(byPlatform, item.platform ?? "", item.platform ?? "Unknown platform", item);
    addBucket(byCountry, item.country ?? "", item.country ?? "Unknown country", item);
    const post = item.post_hook || item.post_code;
    addBucket(byPost, item.post_id ? `${item.post_id}:${item.variant ?? ""}` : "", post
      ? [item.campaign_title, post, item.variant && `Variant ${item.variant}`].filter(Boolean).join(" · ") : "Unknown post", item);
  }
  const closed = byStage.won + byStage.lost;
  return {
    totalLeads, totalDeals: items.length, winRate: closed ? byStage.won / closed : 0, byStage,
    ...moneySummary(totals), byPlatform: breakdown(byPlatform), byPost: breakdown(byPost), byCountry: breakdown(byCountry),
  };
}

export const crm = new Hono<App>();
crm.get("/pipeline", async (c) => {
  const db = c.env.DB;
  const ownerId = c.get("user").id;
  const [rows, counts, campaigns] = await db.batch([
    db.prepare(`SELECT d.id, d.lead_id, d.title, d.stage, d.value_cents, d.currency, d.notes, d.closed_at, d.created_at, d.updated_at,
      l.name, l.email, l.company, l.notes AS lead_notes, l.created_at AS lead_created_at, l.source, l.campaign_id, l.post_id,
      l.click_id, l.platform, l.variant, l.utm_content, l.country, c.title AS campaign_title,
      CASE WHEN l.variant = 'B' THEN COALESCE(e.hook, p.hook) ELSE p.hook END AS post_hook,
      CASE WHEN l.variant = 'B' THEN COALESCE(e.code, p.code) ELSE p.code END AS post_code
      FROM deals d JOIN leads l ON l.id = d.lead_id AND l.user_id = d.user_id
      LEFT JOIN campaigns c ON c.id = l.campaign_id LEFT JOIN posts p ON p.id = l.post_id
      LEFT JOIN experiments e ON e.post_id = p.id
      WHERE d.user_id = ? ORDER BY d.created_at DESC, d.id`).bind(ownerId),
    db.prepare("SELECT COUNT(*) AS total FROM leads WHERE user_id = ?").bind(ownerId),
    db.prepare("SELECT id, title FROM campaigns WHERE user_id = ? ORDER BY created_at DESC, id").bind(ownerId),
  ]);
  const items = rows.results as PipelineItem[];
  const [count] = counts.results as { total: number }[];
  return c.json({ items, summary: summarize(items, count.total), campaigns: campaigns.results });
});
crm.post("/leads", async (c) => {
  const data = await json(c);
  const ownerId = c.get("user").id;
  const campaignId = optionalText(data.campaignId, 100, "campaign");
  const campaign = campaignId ? await c.env.DB.prepare("SELECT id, title, user_id FROM campaigns WHERE id = ? AND user_id = ?")
    .bind(campaignId, ownerId).first<Campaign>() : null;
  if (campaignId && !campaign) throw new HttpError(404, "Campaign not found.");
  return createLead(c, data, campaign, ownerId, "manual");
});
crm.patch("/deals/:id", async (c) => {
  const data = await json(c);
  const stage = data.stage === undefined ? null : data.stage as Stage;
  if (data.stage !== undefined && !stages.includes(stage as Stage)) throw new HttpError(400, "Select a valid deal stage.");
  const deal = await c.env.DB.prepare(`UPDATE deals SET
    closed_at = CASE WHEN CAST(?1 AS TEXT) IS NULL OR ?1 = stage THEN closed_at
      WHEN ?1 IN ('won', 'lost') THEN strftime('%Y-%m-%d %H:%M:%f', 'now') ELSE NULL END,
    stage = COALESCE(?1, stage), value_cents = COALESCE(?2, value_cents), currency = COALESCE(?3, currency),
    title = COALESCE(?4, title), notes = COALESCE(?5, notes), updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = ?6 AND user_id = ?7 RETURNING ${dealFields}`)
    .bind(stage, valueCents(data), data.currency === undefined ? null : currencyCode(data.currency),
      data.title === undefined ? null : str(data.title, 250, "deal title"),
      data.notes === undefined ? null : optionalText(data.notes, 3000, "notes"), c.req.param("id"), c.get("user").id).first();
  if (!deal) throw new HttpError(404, "Deal not found.");
  return c.json({ deal });
});
crm.patch("/leads/:id", async (c) => {
  const data = await json(c);
  const lead = await c.env.DB.prepare(`UPDATE leads SET name = COALESCE(?, name), email = COALESCE(?, email),
    company = COALESCE(?, company), notes = COALESCE(?, notes), updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
    WHERE id = ? AND user_id = ? RETURNING ${leadFields}`)
    .bind(data.name === undefined ? null : str(data.name, 120, "name"), data.email === undefined ? null : emailAddress(data.email),
      data.company === undefined ? null : optionalText(data.company, 160, "company"),
      data.notes === undefined ? null : optionalText(data.notes, 3000, "notes"), c.req.param("id"), c.get("user").id).first();
  if (!lead) throw new HttpError(404, "Lead not found.");
  return c.json({ lead });
});
crm.delete("/leads/:id", async (c) => {
  const result = await c.env.DB.prepare("DELETE FROM leads WHERE id = ? AND user_id = ?").bind(c.req.param("id"), c.get("user").id).run();
  if (!result.meta.changes) throw new HttpError(404, "Lead not found.");
  return c.json({ ok: true });
});
