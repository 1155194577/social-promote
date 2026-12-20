import assert from "node:assert/strict";
import test from "node:test";
import { startCheckout } from "../worker/checkout.ts";

test("parallel checkouts for different plans can only use one Stripe idempotency key", async () => {
  const attempts = [];
  const api = {
    list: async () => ({ data: [] }),
    create: async ({ metadata }, { idempotencyKey }) => { attempts.push([metadata.plan, idempotencyKey]); },
  };
  await Promise.all(["starter", "growth"].map((plan) => startCheckout(api, "cus_1", plan, { metadata: { plan } })));
  assert.deepEqual(attempts, [["starter", "checkout-cus_1-initial"], ["growth", "checkout-cus_1-initial"]]);
});

test("reuse the same plan, and expire the open session before changing plan", async () => {
  const session = { id: "cs_last", status: "open", metadata: { plan: "starter" }, url: "https://checkout.stripe.com/session" };
  const calls = [];
  const api = {
    list: async () => ({ data: [session] }),
    expire: async (id) => { calls.push(id); },
    create: async (_, { idempotencyKey }) => { calls.push(idempotencyKey); },
  };
  assert.equal(await startCheckout(api, "cus_1", "starter", {}), session);
  assert.deepEqual(calls, []);
  await startCheckout(api, "cus_1", "growth", {});
  assert.deepEqual(calls, ["cs_last", "checkout-cus_1-cs_last"]);
});
