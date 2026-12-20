import type { Bandit, LeadScore, LeadSignals, Triage } from "../shared/decisions";

type Observation = { id: string; label: string; clicks: number; conversions: number };

function gamma(shape: number, random: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const base = 1 + c * x;
    if (base <= 0) continue;
    const v = base ** 3;
    const u = 1 - random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < x * x / 2 + d * (1 - v + Math.log(v))) return d * v;
  }
}

function sampler() {
  let state = 2463534242;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) + 0.5) / 2 ** 32;
  };
}

export function allocate(observations: Observation[], draws = 768): Bandit {
  if (!observations.length) return { arms: [], expectedRegretPer1000: null, estimatedLift: null };
  const random = sampler();
  const wins = observations.map(() => 0);
  const posterior = observations.map(({ conversions, clicks }) => [1 + conversions, 9 + clicks - conversions] as const);
  const clicks = observations.reduce((sum, arm) => sum + arm.clicks, 0);
  let bestRate = 0;
  for (let i = 0; i < draws; i++) {
    let best = -1;
    let winner = 0;
    for (const [j, [alpha, beta]] of posterior.entries()) {
      const a = gamma(alpha, random);
      const rate = a / (a + gamma(beta, random));
      if (rate > best) { best = rate; winner = j; }
    }
    wins[winner]++;
    bestRate += best / draws;
  }
  const arms = observations.map((arm, i) => {
    const [alpha, beta] = posterior[i];
    const tiedWins = wins.filter((_, j) => posterior[j][0] === alpha && posterior[j][1] === beta).reduce((total, count, _, tied) => total + count / tied.length, 0);
    const winProbability = tiedWins / draws;
    return { ...arm, posteriorRate: alpha / (alpha + beta), winProbability, allocation: 0.95 * winProbability + 0.05 / observations.length };
  });
  const current = clicks ? arms.reduce((sum, arm) => sum + arm.posteriorRate * arm.clicks / clicks, 0) : 0;
  const recommended = arms.reduce((sum, arm) => sum + arm.posteriorRate * arm.allocation, 0);
  return {
    arms,
    expectedRegretPer1000: clicks && arms.length > 1 ? 1000 * Math.max(0, bestRate - current) : null,
    estimatedLift: current && arms.length > 1 ? recommended / current - 1 : null,
  };
}

export const HIGH_VALUE = 5_000;
export const DEFAULT_THRESHOLD = 0.9;

export function scoreLead(signals: LeadSignals, now: number): LeadScore {
  const { clickDepth, country, targetCountry, platform, platformEvidence, repeatVisits, dealValue, lastVisitAt } = signals;
  const days = lastVisitAt === null ? Infinity : Math.max(0, now - lastVisitAt) / 86400;
  const marketMatch = Boolean(country && country === targetCountry);
  const reasons = [
    { factor: "depth", label: `${clickDepth} distinct tracked links`, points: Math.min(25, 5 * clickDepth) },
    { factor: "country", label: country && targetCountry ? `${country} · ${marketMatch ? "target market" : "outside target market"}` : country ?? "Country unknown", points: marketMatch ? 10 : 0 },
    { factor: "platform", label: platform ? `${platform} · ${platformEvidence === null ? "limited conversion data" : "conversion history"}` : "Platform unknown", points: platformEvidence === null ? 0 : Math.round(10 * platformEvidence) },
    { factor: "repeats", label: `${repeatVisits} return ${repeatVisits === 1 ? "visit" : "visits"}`, points: Math.min(15, 5 * repeatVisits) },
    { factor: "value", label: `US$${dealValue.toLocaleString("en-US")} deal`, points: dealValue >= HIGH_VALUE ? 25 : dealValue >= 1000 ? 15 : dealValue > 0 ? 5 : 0 },
    { factor: "recency", label: days < 1 ? "Visited today" : days <= 30 ? `Visited ${Math.floor(days)}d ago` : Number.isFinite(days) ? "Visited over 30d ago" : "No tracked visit", points: days < 1 ? 15 : days <= 7 ? 10 : days <= 30 ? 5 : 0 },
  ];
  const score = reasons.reduce((sum, reason) => sum + reason.points, 0);
  const priority = score >= 70 ? 0 : score >= 40 ? 1 : 2;
  return { score, reasons, priority, nextAction: priority === 0 ? "Follow up today" : priority === 1 ? "Send tailored follow-up" : "Add to nurture" };
}

const faqs = [
  {
    intent: "Pricing", question: "Is there a free plan?",
    phrases: ["is there a free plan", "do you have a free plan", "can i start for free", "how much does it cost", "what are your pricing plans"],
    keywords: /\b(pricing|prices?|plans?|cost|upgrade|subscription)\b/,
    reply: "Yes. Free Beta includes starter credits for generating campaigns and scheduling posts. See Plans & billing for current paid options.",
  },
  {
    intent: "Attribution", question: "How does link tracking work?",
    phrases: ["how does link tracking work", "how do tracked links work", "where can i see my clicks", "where do i see my link clicks"],
    keywords: /\b(track(?:ed|ing)? links?|clicks?|utm|attribution|conversions?)\b/,
    reply: "Each draft has a unique short link. It redirects to your destination with UTM parameters and records the click. Open Traction to see clicks and conversions.",
  },
  {
    intent: "Publishing", question: "Which platforms can publish directly?",
    phrases: ["which platforms can publish directly", "which platforms support direct publishing", "can i publish directly to linkedin", "can i publish directly to x", "can i publish directly to threads"],
    keywords: /\b(publish\w*|schedul\w*|queue|oauth)\b/,
    reply: "Direct publishing is available for X, LinkedIn, and Threads when the provider is enabled and your account is connected. All supported channels have one-tap copy packs.",
  },
];

export function triageTicket(subject: string, message: string, dealValue: number, threshold: number): Triage {
  const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const text = normalize(`${subject} ${message}`);
  const question = normalize(message).replace(/^(hi|hello|hey|please) /, "").replace(/ (thanks|thank you)$/, "");
  const frustrated = /\b(frustrat\w*|unacceptable|furious|fed up|angry|ridiculous|outraged|terrible|again and again)\b/.test(text);
  const negative = /\b(broken|wrong|not working|doesn t work|cannot|can t|failed|disappointed|bad|unhappy|hate)\b/.test(text);
  const urgencyPattern = /\b(?:(not|no|isn t|aren t|wasn t|weren t)\s+(?:(?:an?|that|very|really)\s+)*)?(urgent(?: right now)?|asap|emergency|immediately|security|breach|hacked|outage|locked out|right now)\b/g;
  const urgentMarkers = [subject, message].flatMap((part) => part.split(/[,.!?;:\n]/))
    .flatMap((clause) => [...normalize(clause).matchAll(urgencyPattern)].flatMap(([, negated, marker]) => negated ? [] : [marker]));
  const urgent = urgentMarkers.length > 0;
  const billing = /\b(refunds?|charg(?:e|ed|es)|invoices?|payment|cancel\w*|fraud)\b/.test(text);
  const sentiment = frustrated ? "frustrated" : negative ? "negative" : /\b(love|great|excellent|helpful|awesome)\b/.test(text) ? "positive" : "neutral";
  const urgency = urgent ? "urgent" : billing || frustrated ? "high" : "normal";
  const exact = faqs.find((faq) => faq.phrases.includes(question));
  const possible = faqs.filter((faq) => faq.keywords.test(text));
  const match = exact && !possible.some((faq) => faq !== exact) ? exact : undefined;
  const topic = exact ?? (possible.length === 1 ? possible[0] : undefined);
  const confidence = match ? 0.98 : 0;
  const reasons = [
    ...(confidence < threshold ? ["FAQ match below threshold"] : []),
    ...(sentiment === "frustrated" || sentiment === "negative" ? [`Customer sentiment: ${sentiment}`] : []),
    ...(urgency !== "normal" ? [`Urgency: ${urgency}`] : []),
    ...(dealValue >= HIGH_VALUE ? ["High-value ticket"] : []),
  ];
  const queued = Boolean(match && !reasons.length);
  return {
    intent: billing ? "Billing" : urgentMarkers.some((marker) => ["security", "breach", "hacked", "locked out"].includes(marker))
      ? "Account access / security" : topic?.intent ?? "General support",
    sentiment, urgency, faq: match?.question ?? null, confidence,
    disposition: queued ? "auto_queued" : "human_escalation", reasons, reply: queued && match ? match.reply : null,
  };
}
