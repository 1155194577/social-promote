import assert from "node:assert/strict";
import test from "node:test";
import Stripe from "stripe";
import { startCheckout } from "../worker/checkout.ts";
const noSubscription = async () => {};
const initial = { version: 0, rotate: async () => assert.fail("unexpected attempt rotation") };

test("parallel checkouts for different plans can only use one Stripe idempotency key", async () => {
  const attempts = [];
  const api = {
    list: async () => ({ data: [] }),
    create: async ({ metadata }, { idempotencyKey }) => { attempts.push([metadata.plan, idempotencyKey]); },
  };
  await Promise.all(["starter", "growth"].map((plan) => startCheckout(api, "cus_1", plan, { metadata: { plan } }, noSubscription, initial)));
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
  assert.equal(await startCheckout(api, "cus_1", "starter", {}, noSubscription, initial), session);
  assert.deepEqual(calls, []);
  await startCheckout(api, "cus_1", "growth", {}, noSubscription, initial);
  assert.deepEqual(calls, ["cs_last", "checkout-cus_1-cs_last"]);
});

test("checkout does not create a new session when a recently completed one has started a subscription", async () => {
  const api = {
    list: async () => ({ data: [{ id: "cs_1", status: "complete" }] }),
    create: async () => assert.fail("unexpected duplicate subscription checkout"),
  };
  await assert.rejects(startCheckout(api, "cus_1", "growth", {}, async () => { throw new Error("active subscription"); }, initial), /active subscription/);
});

test("a cached Stripe creation error does not poison the next checkout for another plan", async () => {
  const cachedError = new Stripe.errors.StripeAPIError({ statusCode: 500, message: "cached Stripe error" });
  const session = { id: "cs_new" };
  const attempts = [];
  let version = 0;
  const api = {
    list: async () => ({ data: [] }),
    create: async ({ metadata }, { idempotencyKey }) => {
      attempts.push([metadata.plan, idempotencyKey]);
      if (idempotencyKey === "checkout-cus_1-initial") throw cachedError;
      return session;
    },
  };
  const start = (plan, current = version) => startCheckout(api, "cus_1", plan, { metadata: { plan } }, noSubscription, {
    version: current,
    rotate: async () => { if (version === current) version++; },
  });
  await Promise.all([assert.rejects(start("starter"), /cached Stripe error/), assert.rejects(start("starter"), /cached Stripe error/)]);
  assert.equal(version, 1);
  assert.equal(await start("growth"), session);
  assert.deepEqual(attempts, [
    ["starter", "checkout-cus_1-initial"], ["starter", "checkout-cus_1-initial"], ["growth", "checkout-cus_1-initial-1"],
  ]);
});

test("uncertain transport errors do not relinquish the idempotency key", async () => {
  const error = new Stripe.errors.StripeConnectionError({ message: "lost Stripe response" });
  const api = { list: async () => ({ data: [] }), create: async () => { throw error; } };
  await assert.rejects(startCheckout(api, "cus_1", "starter", {}, noSubscription, initial), { name: error.name, message: error.message });
});
