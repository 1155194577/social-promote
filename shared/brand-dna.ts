export const brandSocials = {
  instagram: "Instagram", facebook: "Facebook", x: "X", linkedin: "LinkedIn",
  youtube: "YouTube", tiktok: "TikTok", xiaohongshu: "Xiaohongshu", carousell: "Carousell", substack: "Substack",
} as const;

export type BrandSocial = keyof typeof brandSocials;
export const brandSocialIds = Object.keys(brandSocials) as BrandSocial[];

export interface BrandDNA {
  palette: string[];
  tone: string;
  soul: string;
  audience: string;
  themes: string[];
  phrases: string[];
  dos: string[];
  donts: string[];
}

export interface BrandState {
  profile: BrandDNA;
  website: string;
  socials: Partial<Record<BrandSocial, string>>;
  consentAt: number;
  unavailable: (BrandSocial | "website")[];
  synthesis: "ai" | "fallback" | "edited";
}

export const brandTextLimits = { tone: 160, soul: 600, audience: 280 } as const;
export const brandListLimits = { themes: 100, phrases: 140, dos: 140, donts: 140 } as const;
export const brandListSize = 8;
export const brandPaletteSize = 6;
export const brandHex = /^#[0-9a-f]{6}$/i;
