export const PROMO_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const DEFAULT_REFERRAL_CREDITS = 10;

export function normalizeCode(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

export function isValidCode(code: string): boolean {
  return PROMO_CODE_PATTERN.test(code);
}

export interface PromoCodeItem {
  id: string;
  code: string;
  credits: number;
  max_redemptions: number | null;
  redemptions_count: number;
  expires_at: number | null;
  active: number;
  note: string;
  created_at: string;
}

export interface RewardsSummary {
  referralCode: string;
  referralUrl: string;
  referralCredits: number;
  referralCount: number;
  referralCreditsEarned: number;
  referredBy: { code: string; credits: number; createdAt: string } | null;
  redemptions: { code: string; credits: number; createdAt: string }[];
}

export interface RedeemResult {
  kind: "promo" | "referral";
  code: string;
  creditsAdded: number;
  referrerCredits?: number;
  credits: number;
}
