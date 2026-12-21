import { DEFAULT_REFERRAL_CREDITS, isValidCode, normalizeCode, type RedeemResult, type RewardsSummary } from "../shared/promos.ts";
import { HttpError, month, now } from "./core.ts";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateReferralCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let suffix = "";
  for (const byte of bytes) suffix += ALPHABET[byte & 31];
  return `INV-${suffix}`;
}

export async function getReferralCredits(db: D1Database): Promise<number> {
  const value = await db.prepare("SELECT value FROM settings WHERE key = 'referral_credits'").first<number>("value");
  return typeof value === "number" ? value : DEFAULT_REFERRAL_CREDITS;
}

export async function ensureReferralCode(db: D1Database, userId: string): Promise<string> {
  const existing = await db.prepare("SELECT referral_code FROM users WHERE id = ?").bind(userId).first<string | null>("referral_code");
  if (existing) return existing;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateReferralCode();
    try {
      const updated = await db.prepare("UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL").bind(code, userId).run();
      if (updated.meta.changes) return code;
      const current = await db.prepare("SELECT referral_code FROM users WHERE id = ?").bind(userId).first<string | null>("referral_code");
      if (current) return current;
    } catch (error) {
      if (error instanceof Error && (error.message.includes("UNIQUE") || error.message.includes("unique"))) continue;
      throw error;
    }
  }
  throw new Error("Could not generate an invitation code.");
}

export type ResolvedSignupCode =
  | { kind: "promo"; promoId: string; code: string; credits: number }
  | { kind: "referral"; referrerId: string; code: string; credits: number };

type PromoRow = {
  id: string;
  code: string;
  credits: number;
  max_redemptions: number | null;
  redemptions_count: number;
  expires_at: number | null;
  active: number;
};

function assertPromoAvailable(promo: PromoRow) {
  if (promo.active !== 1) throw new HttpError(400, "This promo code is inactive.");
  if (promo.expires_at !== null && promo.expires_at <= now()) throw new HttpError(400, "This promo code has expired.");
  if (promo.max_redemptions !== null && promo.redemptions_count >= promo.max_redemptions) {
    throw new HttpError(400, "This promo code has reached its redemption limit.");
  }
}

export async function resolveCodeForSignup(db: D1Database, rawCode: unknown): Promise<ResolvedSignupCode | null> {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  if (!isValidCode(code)) throw new HttpError(400, "Enter a valid promo or invitation code.");
  const promo = await db.prepare("SELECT id, code, credits, max_redemptions, redemptions_count, expires_at, active FROM promo_codes WHERE code = ?")
    .bind(code).first<PromoRow>();
  if (promo) {
    assertPromoAvailable(promo);
    return { kind: "promo", promoId: promo.id, code: promo.code, credits: promo.credits };
  }
  const referrer = await db.prepare("SELECT id FROM users WHERE referral_code = ?").bind(code).first<{ id: string }>();
  if (referrer) {
    const credits = await getReferralCredits(db);
    return { kind: "referral", referrerId: referrer.id, code, credits };
  }
  throw new HttpError(400, "Promo or invitation code was not found.");
}

export function signupCodeStatements(db: D1Database, userId: string, resolved: ResolvedSignupCode | null): D1PreparedStatement[] {
  if (!resolved) return [];
  const currentMonth = month();
  if (resolved.kind === "promo") {
    return [
      db.prepare("INSERT INTO promo_redemptions (id, promo_id, user_id, credits) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), resolved.promoId, userId, resolved.credits),
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta) VALUES (?, ?, 'grant', ?, ?)")
        .bind(crypto.randomUUID(), userId, currentMonth, resolved.credits),
    ];
  }
  const statements: D1PreparedStatement[] = [
    db.prepare("INSERT INTO referrals (id, referrer_user_id, referred_user_id, code, referrer_credits, referred_credits) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), resolved.referrerId, userId, resolved.code, resolved.credits, resolved.credits),
  ];
  if (resolved.credits > 0) {
    statements.push(
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta, actor_id) VALUES (?, ?, 'grant', ?, ?, ?)")
        .bind(crypto.randomUUID(), userId, currentMonth, resolved.credits, resolved.referrerId),
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta, actor_id) VALUES (?, ?, 'grant', ?, ?, ?)")
        .bind(crypto.randomUUID(), resolved.referrerId, currentMonth, resolved.credits, userId),
    );
  }
  return statements;
}

export async function redeemCodeForUser(db: D1Database, userId: string, rawCode: unknown): Promise<RedeemResult> {
  const code = normalizeCode(rawCode);
  if (!code || !isValidCode(code)) throw new HttpError(400, "Enter a valid promo or invitation code.");
  const currentMonth = month();
  const promo = await db.prepare("SELECT id, code, credits, max_redemptions, redemptions_count, expires_at, active FROM promo_codes WHERE code = ?")
    .bind(code).first<PromoRow>();
  if (promo) {
    const existing = await db.prepare("SELECT id FROM promo_redemptions WHERE promo_id = ? AND user_id = ?").bind(promo.id, userId).first();
    if (existing) throw new HttpError(409, "You have already redeemed this promo code.");
    assertPromoAvailable(promo);
    try {
      await db.batch([
        db.prepare("INSERT INTO promo_redemptions (id, promo_id, user_id, credits) VALUES (?, ?, ?, ?)")
          .bind(crypto.randomUUID(), promo.id, userId, promo.credits),
        db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta) VALUES (?, ?, 'grant', ?, ?)")
          .bind(crypto.randomUUID(), userId, currentMonth, promo.credits),
      ]);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      if (msg.includes("promo_unavailable")) throw new HttpError(400, "This promo code is inactive, expired, or has reached its redemption limit.");
      if (msg.includes("UNIQUE") || msg.includes("unique")) throw new HttpError(409, "You have already redeemed this promo code.");
      throw error;
    }
    const credits = (await db.prepare("SELECT credits FROM users WHERE id = ?").bind(userId).first<number>("credits")) ?? 0;
    return { kind: "promo", code: promo.code, creditsAdded: promo.credits, credits };
  }

  const referrer = await db.prepare("SELECT id FROM users WHERE referral_code = ?").bind(code).first<{ id: string }>();
  if (!referrer) throw new HttpError(404, "Promo or invitation code was not found.");
  if (referrer.id === userId) throw new HttpError(400, "You cannot redeem your own invitation code.");
  const alreadyReferred = await db.prepare("SELECT id FROM referrals WHERE referred_user_id = ?").bind(userId).first();
  if (alreadyReferred) throw new HttpError(409, "You have already redeemed an invitation code.");
  const referralCredits = await getReferralCredits(db);
  const statements: D1PreparedStatement[] = [
    db.prepare("INSERT INTO referrals (id, referrer_user_id, referred_user_id, code, referrer_credits, referred_credits) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), referrer.id, userId, code, referralCredits, referralCredits),
  ];
  if (referralCredits > 0) {
    statements.push(
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta, actor_id) VALUES (?, ?, 'grant', ?, ?, ?)")
        .bind(crypto.randomUUID(), userId, currentMonth, referralCredits, referrer.id),
      db.prepare("INSERT INTO usage (id, user_id, kind, month, credit_delta, actor_id) VALUES (?, ?, 'grant', ?, ?, ?)")
        .bind(crypto.randomUUID(), referrer.id, currentMonth, referralCredits, userId),
    );
  }
  try {
    await db.batch(statements);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg.includes("UNIQUE") || msg.includes("unique")) throw new HttpError(409, "You have already redeemed an invitation code.");
    throw error;
  }
  const credits = (await db.prepare("SELECT credits FROM users WHERE id = ?").bind(userId).first<number>("credits")) ?? 0;
  return { kind: "referral", code, creditsAdded: referralCredits, referrerCredits: referralCredits, credits };
}

export async function tryRedeemForNewGoogleUser(db: D1Database, userId: string, rawCode?: string): Promise<void> {
  if (!rawCode) return;
  try {
    await redeemCodeForUser(db, userId, rawCode);
  } catch (error) {
    if (error instanceof HttpError) return;
    throw error;
  }
}

export async function rewardsSummary(db: D1Database, userId: string, origin: string): Promise<RewardsSummary> {
  const referralCode = await ensureReferralCode(db, userId);
  const [referralCredits, stats, referredBy, redemptions] = await Promise.all([
    getReferralCredits(db),
    db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(referrer_credits), 0) AS earned FROM referrals WHERE referrer_user_id = ?")
      .bind(userId).first<{ count: number; earned: number }>(),
    db.prepare('SELECT code, referred_credits AS credits, created_at AS "createdAt" FROM referrals WHERE referred_user_id = ?')
      .bind(userId).first<{ code: string; credits: number; createdAt: string }>(),
    db.prepare('SELECT p.code, r.credits, r.created_at AS "createdAt" FROM promo_redemptions r JOIN promo_codes p ON p.id = r.promo_id WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 50')
      .bind(userId).all<{ code: string; credits: number; createdAt: string }>(),
  ]);
  return {
    referralCode,
    referralUrl: `${origin}/signup?ref=${encodeURIComponent(referralCode)}`,
    referralCredits,
    referralCount: Number(stats?.count ?? 0),
    referralCreditsEarned: Number(stats?.earned ?? 0),
    referredBy: referredBy ? { code: referredBy.code, credits: Number(referredBy.credits), createdAt: referredBy.createdAt } : null,
    redemptions: redemptions.results.map((row) => ({ code: row.code, credits: Number(row.credits), createdAt: row.createdAt })),
  };
}
