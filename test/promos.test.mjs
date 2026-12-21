import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { isValidCode, normalizeCode } from "../shared/promos.ts";
import { hash } from "../worker/core.ts";
import { app } from "../worker/index.ts";
import { generateReferralCode } from "../worker/promos.ts";

const origin = "https://promos.example";
const migrationDir = new URL("../migrations/", import.meta.url);

async function setup(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of readdirSync(migrationDir).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrationDir), "utf8"));
  }
  sqlite.exec(`
    INSERT INTO users (id, email, password, credits, admin_provisioned) VALUES
      ('admin', 'admin@example.com', 'hash', 50, 1),
      ('alice', 'alice@example.com', 'hash', 50, 0),
      ('bob', 'bob@example.com', 'hash', 50, 0),
      ('carol', 'carol@example.com', 'hash', 50, 0);
  `);
  const tokens = {
    admin: "a".repeat(43),
    alice: "b".repeat(43),
    bob: "c".repeat(43),
    carol: "d".repeat(43),
  };
  for (const [id, token] of Object.entries(tokens)) {
    sqlite.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(await hash(token), id, Math.floor(Date.now() / 1000) + 3600);
  }
  const DB = {
    prepare(sql) {
      const prepared = sqlite.prepare(sql);
      const bind = (...values) => ({
        first: async (key) => {
          const row = prepared.get(...values);
          return key ? row?.[key] ?? null : row ?? null;
        },
        all: async () => ({ results: prepared.all(...values) }),
        run: async () => ({ meta: { changes: prepared.run(...values).changes } }),
        batchResult: () => ({ results: prepared.all(...values), meta: { changes: 0 } }),
        batchRun: () => {
          const info = prepared.run(...values);
          return { results: [], meta: { changes: info.changes } };
        },
        isSelect: /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql),
      });
      return { ...bind(), bind };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map((statement) => statement.isSelect ? statement.batchResult() : statement.batchRun());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = { DB, SITE_URL: origin, ADMIN_EMAILS: "admin@example.com" };
  const request = (path, method = "GET", data, identity = "alice") => app.request(origin + path, {
    method,
    headers: {
      Origin: origin,
      ...(identity && { Cookie: `__Host-promote=${tokens[identity]}` }),
      ...(data !== undefined && { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  }, env);
  const creditsOf = (id) => sqlite.prepare("SELECT credits FROM users WHERE id = ?").get(id).credits;
  return { sqlite, request, creditsOf };
}

test("promo and invitation code normalization and format validation", () => {
  assert.equal(normalizeCode("  welcome_25 "), "WELCOME_25");
  assert.equal(normalizeCode(null), "");
  assert.equal(isValidCode("WELCOME25"), true);
  assert.equal(isValidCode("INV-K7M3P9X2"), true);
  assert.equal(isValidCode("AB"), false);
  assert.equal(isValidCode("BAD CODE"), false);
  assert.equal(isValidCode("-START"), false);
  const generated = generateReferralCode();
  assert.match(generated, /^INV-[A-Z2-9]{8}$/);
  assert.equal(isValidCode(generated), true);
});

test("admin manages referral bonus settings and promo code lifecycle", async (t) => {
  const { request } = await setup(t);

  assert.equal((await request("/api/admin/promos", "GET", undefined, "alice")).status, 403);

  const initialSettings = await (await request("/api/admin/settings", "GET", undefined, "admin")).json();
  assert.equal(initialSettings.betaCredits, 50);
  assert.equal(initialSettings.referralCredits, 10);

  const updatedSettings = await (await request("/api/admin/settings", "PATCH", { referralCredits: 15 }, "admin")).json();
  assert.equal(updatedSettings.betaCredits, 50);
  assert.equal(updatedSettings.referralCredits, 15);

  const createRes = await request("/api/admin/promos", "POST", {
    code: " launch25 ",
    credits: 25,
    maxRedemptions: 2,
    expiresAt: "2099-12-31",
    note: "Launch campaign",
  }, "admin");
  assert.equal(createRes.status, 201);
  const { promo } = await createRes.json();
  assert.equal(promo.code, "LAUNCH25");
  assert.equal(promo.credits, 25);
  assert.equal(promo.max_redemptions, 2);
  assert.equal(promo.active, 1);

  const dupRes = await request("/api/admin/promos", "POST", { code: "LAUNCH25", credits: 10 }, "admin");
  assert.equal(dupRes.status, 409);

  const list = await (await request("/api/admin/promos", "GET", undefined, "admin")).json();
  assert.equal(list.promos.length, 1);
  assert.equal(list.referralCredits, 15);

  const pauseRes = await request(`/api/admin/promos/${promo.id}`, "PATCH", { active: false }, "admin");
  assert.equal(pauseRes.status, 200);
  assert.equal((await pauseRes.json()).promo.active, 0);

  const delRes = await request(`/api/admin/promos/${promo.id}`, "DELETE", undefined, "admin");
  assert.equal(delRes.status, 200);
  assert.equal((await (await request("/api/admin/promos", "GET", undefined, "admin")).json()).promos.length, 0);
});

test("promo code redemption enforces uniqueness, max uses, active flag, and expiry", async (t) => {
  const { request, creditsOf } = await setup(t);

  const { promo } = await (await request("/api/admin/promos", "POST", {
    code: "ONEUSE",
    credits: 30,
    maxRedemptions: 1,
  }, "admin")).json();

  const aliceRedeem = await request("/api/billing/redeem", "POST", { code: "oneuse" }, "alice");
  assert.equal(aliceRedeem.status, 200);
  const aliceBody = await aliceRedeem.json();
  assert.equal(aliceBody.kind, "promo");
  assert.equal(aliceBody.creditsAdded, 30);
  assert.equal(aliceBody.credits, 80);
  assert.equal(creditsOf("alice"), 80);

  // Same user cannot redeem twice
  assert.equal((await request("/api/billing/redeem", "POST", { code: "ONEUSE" }, "alice")).status, 409);

  // Max redemptions reached for another user
  assert.equal((await request("/api/billing/redeem", "POST", { code: "ONEUSE" }, "bob")).status, 400);
  assert.equal(creditsOf("bob"), 50);

  // Cannot lower maxRedemptions below current redemptions_count
  await request(`/api/admin/promos/${promo.id}`, "PATCH", { maxRedemptions: 2 }, "admin");
  assert.equal((await request("/api/billing/redeem", "POST", { code: "ONEUSE" }, "bob")).status, 200);
  assert.equal((await request(`/api/admin/promos/${promo.id}`, "PATCH", { maxRedemptions: 1 }, "admin")).status, 400);

  // Paused promo rejected
  const { promo: paused } = await (await request("/api/admin/promos", "POST", { code: "PAUSED10", credits: 10 }, "admin")).json();
  await request(`/api/admin/promos/${paused.id}`, "PATCH", { active: false }, "admin");
  assert.equal((await request("/api/billing/redeem", "POST", { code: "PAUSED10" }, "carol")).status, 400);

  // Expired promo rejected
  await request("/api/admin/promos", "POST", { code: "OLD10", credits: 10, expiresAt: "2020-01-01" }, "admin");
  assert.equal((await request("/api/billing/redeem", "POST", { code: "OLD10" }, "carol")).status, 400);

  // Used promo cannot be deleted so customer redemption history is preserved
  assert.equal((await request(`/api/admin/promos/${promo.id}`, "DELETE", undefined, "admin")).status, 409);

  // Rewards history shows Alice's redeemed promo
  const rewards = await (await request("/api/billing/rewards", "GET", undefined, "alice")).json();
  assert.equal(rewards.redemptions.length, 1);
  assert.equal(rewards.redemptions[0].code, "ONEUSE");
  assert.equal(rewards.redemptions[0].credits, 30);
});

test("referral invitation codes award bonus credits to both inviter and invitee at signup and post-signup", async (t) => {
  const { request, creditsOf } = await setup(t);

  // Alice gets a lazily generated invitation code
  const aliceRewards = await (await request("/api/billing/rewards", "GET", undefined, "alice")).json();
  assert.match(aliceRewards.referralCode, /^INV-[A-Z2-9]{8}$/);
  assert.equal(aliceRewards.referralUrl, `${origin}/signup?ref=${aliceRewards.referralCode}`);
  assert.equal(aliceRewards.referralCredits, 10);
  assert.equal(aliceRewards.referralCount, 0);

  // Alice cannot redeem her own code
  assert.equal((await request("/api/billing/redeem", "POST", { code: aliceRewards.referralCode }, "alice")).status, 400);

  // Invalid code on signup fails cleanly before creating account
  const badSignup = await request("/api/auth/signup", "POST", {
    email: "dave@example.com",
    password: "super-secure-password",
    code: "NO_SUCH_CODE",
  }, null);
  assert.equal(badSignup.status, 400);

  // Dave signs up with Alice's invitation code -> both receive +10 free credits (Dave: 50 + 10 = 60, Alice: 50 + 10 = 60)
  const signupRes = await request("/api/auth/signup", "POST", {
    email: "dave@example.com",
    password: "super-secure-password",
    code: aliceRewards.referralCode.toLowerCase(),
  }, null);
  assert.equal(signupRes.status, 201);
  const { user: dave } = await signupRes.json();
  assert.equal(dave.credits, 60);
  assert.equal(creditsOf("alice"), 60);

  // Existing user Bob redeems Alice's invitation code via /api/billing/redeem
  const bobRedeem = await request("/api/billing/redeem", "POST", { code: aliceRewards.referralCode }, "bob");
  assert.equal(bobRedeem.status, 200);
  const bobBody = await bobRedeem.json();
  assert.equal(bobBody.kind, "referral");
  assert.equal(bobBody.creditsAdded, 10);
  assert.equal(bobBody.referrerCredits, 10);
  assert.equal(bobBody.credits, 60);
  assert.equal(creditsOf("alice"), 70);

  // Bob cannot redeem a second referral code (e.g. Carol's)
  const carolRewards = await (await request("/api/billing/rewards", "GET", undefined, "carol")).json();
  assert.equal((await request("/api/billing/redeem", "POST", { code: carolRewards.referralCode }, "bob")).status, 409);

  // Alice's rewards summary shows 2 invited friends and +20 credits earned
  const aliceAfter = await (await request("/api/billing/rewards", "GET", undefined, "alice")).json();
  assert.equal(aliceAfter.referralCount, 2);
  assert.equal(aliceAfter.referralCreditsEarned, 20);

  // Bob's rewards summary shows referredBy
  const bobAfter = await (await request("/api/billing/rewards", "GET", undefined, "bob")).json();
  assert.equal(bobAfter.referredBy.code, aliceRewards.referralCode);
  assert.equal(bobAfter.referredBy.credits, 10);

  // Signup with a promo code works too
  await request("/api/admin/promos", "POST", { code: "SIGNUP40", credits: 40 }, "admin");
  const eveRes = await request("/api/auth/signup", "POST", {
    email: "eve@example.com",
    password: "super-secure-password",
    code: "SIGNUP40",
  }, null);
  assert.equal(eveRes.status, 201);
  assert.equal((await eveRes.json()).user.credits, 90);
});
