import { Hono } from "hono";
import Stripe from "stripe";
import { plans, type Plan } from "../shared/catalog.ts";
import { HttpError, json, site, type App, type Env } from "./core.ts";
import { readRequestText } from "./request-body.ts";
import { startCheckout } from "./checkout.ts";
import { redeemCodeForUser, rewardsSummary } from "./promos.ts";

const paid = ["starter", "pro", "growth"] as const;
type Paid = (typeof paid)[number];
const prices = (env: Env) => ({ starter: env.STRIPE_PRICE_STARTER, pro: env.STRIPE_PRICE_PRO, growth: env.STRIPE_PRICE_GROWTH });
const stripe = (env: Env) => new Stripe(env.STRIPE_SECRET_KEY!, { httpClient: Stripe.createFetchHttpClient() });
const active = (s: Stripe.Subscription) => s.status === "active" || s.status === "trialing" || s.status === "past_due";

export const billing = new Hono<App>();

billing.get("/", (c) => c.json({
  plans,
  mode: c.env.STRIPE_SECRET_KEY && c.env.STRIPE_WEBHOOK_SECRET ? "stripe" : "demo",
  available: paid.filter((plan) => c.env.STRIPE_SECRET_KEY && c.env.STRIPE_WEBHOOK_SECRET && prices(c.env)[plan]),
}));

billing.post("/checkout", async (c) => {
  const user = c.get("user");
  const { plan } = await json(c);
  if (!paid.includes(plan as Paid)) throw new HttpError(400, "Choose a paid plan.");
  const price = prices(c.env)[plan as Paid];
  if (!c.env.STRIPE_SECRET_KEY || !c.env.STRIPE_WEBHOOK_SECRET || !price) {
    return c.json({ mode: "demo", message: "Stripe checkout is not configured for this plan. No payment was taken." });
  }
  const api = stripe(c.env);
  const customer = user.stripe_customer || (await api.customers.create({ email: user.email, metadata: { user_id: user.id } }, { idempotencyKey: `customer-${user.id}` })).id;
  const db = c.env.DB;
  const attempt = await db.prepare("UPDATE users SET stripe_customer = ? WHERE id = ? RETURNING checkout_attempt")
    .bind(customer, user.id).first<number>("checkout_attempt");
  if (attempt === null) throw new HttpError(401, "Sign in before starting checkout.");
  try {
    const session = await startCheckout(api.checkout.sessions, customer, plan as Paid, {
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      line_items: [{ price, quantity: 1 }],
      metadata: { plan: plan as Paid },
      success_url: `${site(c)}/billing?checkout=complete`,
      cancel_url: `${site(c)}/billing`,
    }, async () => {
      const subscriptions = await api.subscriptions.list({ customer, status: "all", limit: 20 });
      if (subscriptions.data.some((s) => active(s) || s.status === "unpaid" || s.status === "paused")) {
        throw new HttpError(409, "Manage your existing subscription in the billing portal.");
      }
    }, {
      version: attempt,
      rotate: async () => {
        await db.prepare("UPDATE users SET checkout_attempt = checkout_attempt + 1 WHERE id = ? AND checkout_attempt = ?")
          .bind(user.id, attempt).run();
      },
    });
    return c.json({ mode: "stripe", url: session.url });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeIdempotencyError ||
        (error instanceof Stripe.errors.StripeError && error.code === "idempotency_key_in_use")) {
      throw new HttpError(409, "Another checkout is in progress. Close it or try again.");
    }
    throw error;
  }
});

billing.post("/portal", async (c) => {
  if (!c.env.STRIPE_SECRET_KEY) return c.json({ mode: "demo", message: "The Stripe billing portal is not configured." });
  const customer = c.get("user").stripe_customer;
  if (!customer) throw new HttpError(409, "Start a Stripe checkout before opening the billing portal.");
  const session = await stripe(c.env).billingPortal.sessions.create({ customer, return_url: `${site(c)}/billing` });
  return c.json({ mode: "stripe", url: session.url });
});

billing.get("/rewards", async (c) => c.json(await rewardsSummary(c.env.DB, c.get("user").id, site(c))));

billing.post("/redeem", async (c) => {
  const data = await json(c);
  return c.json(await redeemCodeForUser(c.env.DB, c.get("user").id, data.code));
});

export const webhooks = new Hono<App>();
webhooks.post("/stripe", async (c) => {
  const { STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, DB } = c.env;
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET) throw new HttpError(503, "Stripe webhooks are not configured.");
  const signature = c.req.header("Stripe-Signature");
  if (!signature) throw new HttpError(400, "Missing Stripe signature.");
  const body = await readRequestText(c.req.raw, 1048576);
  if (body === null) throw new HttpError(400, "Request too large.");
  const api = stripe(c.env);
  let event: Stripe.Event;
  try {
    event = await api.webhooks.constructEventAsync(body, signature, STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider());
  } catch {
    throw new HttpError(400, "Invalid Stripe signature.");
  }
  let customer: string | Stripe.Customer | Stripe.DeletedCustomer | null;
  switch (event.type) {
    case "checkout.session.completed":
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      customer = event.data.object.customer;
      break;
    default:
      return c.json({ ok: true });
  }
  const id = typeof customer === "string" ? customer : customer?.id;
  if (!id || !await DB.prepare("SELECT id FROM users WHERE stripe_customer = ?").bind(id).first()) return c.json({ ok: true });
  if (await DB.prepare("SELECT id FROM stripe_events WHERE id = ?").bind(event.id).first()) return c.json({ ok: true });
  const configured = prices(c.env);
  const byPrice = new Map(paid.flatMap((plan) => configured[plan] ? [[configured[plan], plan] as const] : []));
  let plan: Plan = "beta";
  let subscription: string | null = null;
  const current = await api.subscriptions.list({ customer: id, status: "all", limit: 100 });
  for (const candidate of current.data.filter(active)) {
    for (const item of candidate.items.data) {
      const match = byPrice.get(item.price.id);
      if (match && plans[match].generation > plans[plan].generation) {
        plan = match;
        subscription = candidate.id;
      }
    }
  }
  await DB.batch([
    DB.prepare(`UPDATE users SET plan = ?, stripe_subscription = ? WHERE stripe_customer = ?
      AND NOT EXISTS (SELECT 1 FROM stripe_events WHERE id = ? OR (customer_id = ? AND created > ?))`).bind(plan, subscription, id, event.id, id, event.created),
    DB.prepare("INSERT OR IGNORE INTO stripe_events (id, created, customer_id) VALUES (?, ?, ?)").bind(event.id, event.created, id),
  ]);
  return c.json({ ok: true });
});
