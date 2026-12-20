import Stripe from "stripe";

type CheckoutApi = Pick<Stripe.Checkout.SessionsResource, "list" | "expire" | "create">;
type CheckoutAttempt = { version: number; rotate: () => Promise<void> };

export async function startCheckout(api: CheckoutApi, customer: string, plan: string, params: Stripe.Checkout.SessionCreateParams, assertNoSubscription: () => Promise<void>, attempt: CheckoutAttempt) {
  const recent = (await api.list({ customer, limit: 20 })).data;
  await assertNoSubscription();
  const open = recent.filter((session) => session.status === "open");
  const reusable = open.find((session) => session.metadata?.plan === plan && session.url);
  for (const session of open) {
    if (session.id !== reusable?.id) await api.expire(session.id);
  }
  if (reusable) return reusable;
  const suffix = attempt.version ? `-${attempt.version}` : "";
  try {
    return await api.create(params, { idempotencyKey: `checkout-${customer}-${recent[0]?.id ?? "initial"}${suffix}` });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeAPIError &&
        (error.statusCode === 500 || error.headers?.["idempotent-replayed"] === "true")) {
      await attempt.rotate();
    }
    throw error;
  }
}
