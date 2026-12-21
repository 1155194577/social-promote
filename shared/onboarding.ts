import type { Platform } from "./catalog.ts";

export const goals = { awareness: "Build awareness", sales: "Drive sales", signups: "Get signups", community: "Grow a community" } as const;
export const tones = { conversational: "Conversational", professional: "Professional", playful: "Playful", bold: "Bold" } as const;
export const frequencies = { occasional: "Occasionally", weekly: "Weekly", several: "Several times a week", daily: "Daily" } as const;

export interface Preferences {
  name: string;
  url: string;
  category: string;
  goal: keyof typeof goals;
  platforms: Platform[];
  customPlatform?: string;
  audience: string;
  regions: string;
  tone: keyof typeof tones;
  frequency: keyof typeof frequencies;
}
export interface OnboardingState {
  status: "pending" | "skipped" | "completed";
  preferences: Preferences | null;
}
