import type { Platform } from "./catalog";

export const categories = ["sales", "support", "bug", "billing"] as const;
export const urgencies = ["low", "normal", "high", "urgent"] as const;
export const statuses = ["open", "pending", "escalated", "resolved"] as const;
export type Category = typeof categories[number];
export type Urgency = typeof urgencies[number];
export type Status = typeof statuses[number];
export type Faq = { id: string; question: string; answer: string };
export type Ticket = {
  id: string; source: "form" | "comment" | "dm"; platform: Platform | null; author: string; email: string | null;
  message: string; category: Category; urgency: Urgency; status: Status; created_at: number; due_at: number;
  resolved_at: number | null; handoff: string | null; draft: string | null; sent_at: number | null; sending: number;
  canSend: boolean; conversationUrl: string | null;
};
