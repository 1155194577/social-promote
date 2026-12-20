export type BanditArm = {
  id: string;
  label: string;
  clicks: number;
  conversions: number;
  posteriorRate: number;
  winProbability: number;
  allocation: number;
};

export type Bandit = {
  arms: BanditArm[];
  expectedRegretPer1000: number | null;
  estimatedLift: number | null;
};

export type BanditsResponse = {
  campaigns: { id: string; title: string }[];
  campaignId: string | null;
  experiments: { postId: string; label: string; bandit: Bandit }[];
  platforms: Bandit;
  windows: Bandit;
  unattributedWindowClicks: number;
};

export type LeadSignals = {
  clickDepth: number;
  country: string | null;
  targetCountry: string | null;
  platform: string | null;
  platformEvidence: number | null;
  repeatVisits: number;
  dealValue: number | null;
  lastVisitAt: number | null;
};

export type LeadScore = {
  score: number;
  reasons: { factor: string; label: string; points: number }[];
  nextAction: "Follow up today" | "Send tailored follow-up" | "Add to nurture";
  priority: number;
};

export type ScoredLead = LeadScore & { id: string; name: string; email: string; campaign: string | null; signals: LeadSignals };

export type Triage = {
  intent: string;
  sentiment: "frustrated" | "negative" | "neutral" | "positive";
  urgency: "urgent" | "high" | "normal";
  faq: string | null;
  confidence: number;
  disposition: "auto_queued" | "human_escalation";
  reasons: string[];
  reply: string | null;
};

export type Ticket = Triage & { id: string; subject: string; message: string; dealValue: number; createdAt: number };
export type TriageResponse = { threshold: number; highValue: number; tickets: Ticket[] };
