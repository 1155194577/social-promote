import { Hono } from "hono";
import { platformIds, type Platform } from "../shared/catalog.ts";
import { categories, statuses, urgencies, type Faq, type Ticket, type Urgency } from "../shared/support.ts";
import { charge, clientIp, HttpError, json, now, str, summary, usageFailure, type App, type Ctx } from "./core.ts";
import { draftSupportReply } from "./desk-ai.ts";
import { canReplyToX, replyToX } from "./social.ts";

const sla: Record<Urgency, number> = { low: 72, normal: 24, high: 8, urgent: 2 };
type StoredTicket = Omit<Ticket, "canSend" | "conversationUrl"> & { publication_id: string | null; remote_comment_id: string | null; oauth_account: string | null };
type Product = { id: string; title: string; description: string };

export const publicSupportPath = /^\/api\/public\/support\/[0-9a-f-]{36}$/;
export const publicSupport = new Hono<App>();
export const support = new Hono<App>();

function choice<T extends string>(list: readonly T[], value: unknown, field: string): T {
  const option = list.find((item) => item === value);
  if (!option) throw new HttpError(400, `Invalid ${field}.`);
  return option;
}

function contact(value: unknown) {
  const email = str(value, 254, "email");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email.");
  return email;
}

async function product(c: Ctx, owner?: string) {
  const row = await c.env.DB.prepare("SELECT id, title, description FROM campaigns WHERE id = ? AND (CAST(? AS TEXT) IS NULL OR user_id = ?)")
    .bind(c.req.param("campaignId"), owner ?? null, owner ?? null).first<Product>();
  if (!row) throw new HttpError(404, "Support product not found.");
  return row;
}
const ownedProduct = (c: Ctx) => product(c, c.get("user").id);

publicSupport.use("/:campaignId", async (c, next) => {
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type");
  await next();
});
publicSupport.options("/:campaignId", (c) => c.body(null, 204));
publicSupport.get("/:campaignId", async (c) => {
  const { title } = await product(c);
  return c.json({ title });
});
publicSupport.post("/:campaignId", async (c) => {
  const ip = clientIp(c) || "local";
  if (c.env.AUTH_LIMIT && !(await c.env.AUTH_LIMIT.limit({ key: `support:${ip}` })).success) {
    throw new HttpError(429, "Too many requests. Try again in a minute.");
  }
  const data = await json(c);
  const { id } = await product(c);
  const author = str(data.name, 100, "name");
  const email = contact(data.email);
  const message = str(data.message, 3000, "message");
  const category = choice(categories, data.category ?? "support", "category");
  const ticketId = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO support_tickets (id, campaign_id, source, author, email, message, category) VALUES (?, ?, 'form', ?, ?, ?, ?)")
    .bind(ticketId, id, author, email, message, category).run();
  return c.json({ id: ticketId, status: "open" }, 201);
});

const ticketFields = `SELECT t.*, s.oauth_account FROM support_tickets t
  LEFT JOIN publications s ON t.publication_id = s.id WHERE t.campaign_id = ?`;

function displayTicket(c: Ctx, row: StoredTicket): Ticket {
  const { oauth_account, publication_id: _publication, remote_comment_id, ...ticket } = row;
  const xComment = ticket.platform === "x" && remote_comment_id && /^\d{1,25}$/.test(remote_comment_id) ? remote_comment_id : null;
  return {
    ...ticket,
    canSend: Boolean(xComment && oauth_account && canReplyToX(c.env)),
    conversationUrl: xComment ? `https://x.com/i/web/status/${xComment}` : null,
  };
}

async function ticket(c: Ctx, campaignId: string) {
  const row = await c.env.DB.prepare(ticketFields + " AND t.id = ?").bind(campaignId, c.req.param("ticketId")).first<StoredTicket>();
  if (!row) throw new HttpError(404, "Ticket not found.");
  return row;
}

const faqRows = (db: D1Database, id: string) => db.prepare("SELECT id, question, answer FROM product_faq WHERE campaign_id = ? ORDER BY id")
  .bind(id).all<Faq>();

support.get("/:campaignId", async (c) => {
  const { id } = await ownedProduct(c);
  const status = c.req.query("status");
  if (status) choice(statuses, status, "status");
  const page = Number(c.req.query("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) throw new HttpError(400, "Invalid inbox page.");
  const [tickets, faq] = await Promise.all([
    c.env.DB.prepare(ticketFields + ` AND (CAST(? AS TEXT) IS NULL OR t.status = ?)
      ORDER BY (t.status = 'resolved'), CASE WHEN t.status = 'resolved' THEN -t.updated_at ELSE t.due_at END, t.id LIMIT 41 OFFSET ?`)
      .bind(id, status ?? null, status ?? null, page * 40).all<StoredTicket>(),
    faqRows(c.env.DB, id),
  ]);
  return c.json({ tickets: tickets.results.slice(0, 40).map((row) => displayTicket(c, row)), more: tickets.results.length > 40, faq: faq.results });
});

support.post("/:campaignId/dm", async (c) => {
  const { id } = await ownedProduct(c);
  const data = await json(c);
  const platform = choice(platformIds, data.platform, "platform");
  const author = str(data.author, 100, "sender");
  const message = str(data.message, 3000, "message");
  const ticketId = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO support_tickets (id, campaign_id, source, platform, author, message) VALUES (?, ?, 'dm', ?, ?, ?)")
    .bind(ticketId, id, platform, author, message).run();
  return c.json({ id: ticketId }, 201);
});

support.post("/:campaignId/faq", async (c) => {
  const { id } = await ownedProduct(c);
  const data = await json(c);
  const question = str(data.question, 240, "question");
  const answer = str(data.answer, 800, "answer");
  const key = crypto.randomUUID();
  const result = await c.env.DB.prepare(`INSERT INTO product_faq (id, campaign_id, question, answer)
    SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM product_faq WHERE campaign_id = ?) < 20`).bind(key, id, question, answer, id).run();
  if (!result.meta.changes) throw new HttpError(409, "This product can store up to 20 FAQ snippets.");
  return c.json({ id: key }, 201);
});

support.delete("/:campaignId/faq/:faqId", async (c) => {
  const { id } = await ownedProduct(c);
  const result = await c.env.DB.prepare("DELETE FROM product_faq WHERE campaign_id = ? AND id = ?").bind(id, c.req.param("faqId")).run();
  if (!result.meta.changes) throw new HttpError(404, "FAQ snippet not found.");
  return c.json({ ok: true });
});

support.patch("/:campaignId/tickets/:ticketId", async (c) => {
  const { id } = await ownedProduct(c);
  const row = await ticket(c, id);
  const data = await json(c);
  const category = choice(categories, data.category ?? row.category, "category");
  const urgency = choice(urgencies, data.urgency ?? row.urgency, "urgency");
  const status = choice(statuses, data.status ?? row.status, "status");
  const handoff = data.handoff === undefined ? row.handoff : str(data.handoff, 1000, "handoff note");
  const time = now();
  await c.env.DB.prepare(`UPDATE support_tickets SET category = ?, urgency = ?, status = ?, handoff = ?, updated_at = ?,
    due_at = created_at + ?, resolved_at = CASE WHEN ? = 'resolved' THEN COALESCE(resolved_at, ?) ELSE NULL END WHERE id = ?`)
    .bind(category, urgency, status, handoff, time, sla[urgency] * 3600, status, time, row.id).run();
  return c.json({ ok: true });
});

function relevantFaq(message: string, faq: Faq[]) {
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ").replace(/[.!?。]+$/u, "").trimEnd();
  const words = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const weight = (word: string) => /\p{N}/u.test(word) ? 2 : word.length >= 3 ? 1 : 0;
  const phrase = normalize(message);
  const terms = new Set(words(phrase));
  return faq.map((item) => {
    const question = normalize(item.question);
    return {
      item, exact: phrase !== "" && question === phrase,
      score: words(question).reduce((score, word) => score + (terms.has(word) ? weight(word) : 0), 0),
    };
  }).filter(({ exact, score }) => exact || score > 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score).slice(0, 8)
    .map(({ item }) => ({ question: item.question, answer: item.answer }));
}

support.post("/:campaignId/tickets/:ticketId/draft", async (c) => {
  const campaign = await ownedProduct(c);
  const row = await ticket(c, campaign.id);
  const account = await summary(c.env.DB, c.get("user"));
  if (account.usage.generation.used >= account.usage.generation.limit) throw new HttpError(429, "You reached your monthly plan quota.");
  if (account.plan === "beta" && account.credits === 0) throw new HttpError(402, "You are out of beta credits.");
  const faq = relevantFaq(row.message, (await faqRows(c.env.DB, campaign.id)).results);
  const text = await draftSupportReply(c.env, c.get("user").id, {
    product: campaign.title, description: campaign.description, faq, message: row.message, category: row.category,
  });
  const db = c.env.DB;
  try {
    await db.batch([
      charge(db, c.get("user").id, "generation", crypto.randomUUID()),
      db.prepare("UPDATE support_tickets SET draft = ?, updated_at = ? WHERE id = ?").bind(text, now(), row.id),
    ]);
  } catch (error) { usageFailure(error); }
  return c.json({ draft: text });
});

support.post("/:campaignId/tickets/:ticketId/send", async (c) => {
  const campaign = await ownedProduct(c);
  const row = await ticket(c, campaign.id);
  if (!displayTicket(c, row).canSend || !row.oauth_account || !row.remote_comment_id) {
    throw new HttpError(409, "Copy this reply and send it in the original channel.");
  }
  const text = str((await json(c)).text, 280, "reply");
  const db = c.env.DB;
  await replyToX(c.env, c.get("user").id, row.oauth_account, row.remote_comment_id, text, async () => {
    const claim = await db.prepare("UPDATE support_tickets SET sending = 1 WHERE id = ? AND sending = 0 AND sent_at IS NULL").bind(row.id).run();
    if (!claim.meta.changes) throw new HttpError(409, "A reply was sent or its delivery is unconfirmed. Check X before replying again.");
  });
  await db.prepare(`UPDATE support_tickets SET sent_at = ?, updated_at = ?, sending = 0,
    status = CASE WHEN status = 'open' THEN 'pending' ELSE status END WHERE id = ?`).bind(now(), now(), row.id).run();
  return c.json({ ok: true });
});
