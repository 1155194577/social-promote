import type Stripe from "stripe";

type CheckoutApi = Pick<Stripe.Checkout.SessionsResource, "list" | "expire" | "create">;

export async function startCheckout(api: CheckoutApi, customer: string, plan: string, params: Stripe.Checkout.SessionCreateParams, assertNoSubscription: () => Promise<void>) {
  const recent = (await api.list({ customer, limit: 20 })).data;
  await assertNoSubscription();
  const open = recent.filter((session) => session.status === "open");
  const reusable = open.find((session) => session.metadata?.plan === plan && session.url);
  for (const session of open) {
    if (session.id !== reusable?.id) await api.expire(session.id);
  }
  if (reusable) return reusable;
  return api.create(params, { idempotencyKey: `checkout-${customer}-${recent[0]?.id ?? "initial"}` });
}
