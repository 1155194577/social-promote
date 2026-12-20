import assert from "node:assert/strict";
import test from "node:test";
import { allocate, DEFAULT_THRESHOLD, scoreLead, triageTicket } from "../worker/decision-models.ts";

test("Thompson sampling favors the better-converting arm while preserving exploration", () => {
  const a = { id: "A", label: "A", clicks: 100, conversions: 8 };
  const b = { id: "B", label: "B", clicks: 100, conversions: 25 };
  const cold = allocate([a, b].map((arm) => ({ ...arm, clicks: 0, conversions: 0 })));
  assert.deepEqual(cold.arms.map((arm) => arm.allocation), [0.5, 0.5]);
  assert.equal(cold.estimatedLift, null);
  const { arms: [lower, higher], estimatedLift, expectedRegretPer1000 } = allocate([a, b]);
  assert.ok(higher.winProbability > 0.9);
  assert.ok(higher.allocation > cold.arms[1].allocation);
  assert.ok(lower.allocation > 0 && lower.allocation < 0.1);
  assert.ok(Math.abs(lower.allocation + higher.allocation - 1) < 1e-10);
  assert.ok(estimatedLift > 0);
  assert.ok(expectedRegretPer1000 > 0);
});

test("Lead factors explain a bounded score and prioritize recent high-intent leads", () => {
  const now = 1760000000;
  const warm = scoreLead({ clickDepth: 20, country: "JP", targetCountry: "JP", platform: "x", platformEvidence: 1, repeatVisits: 10, dealValue: 5000, lastVisitAt: now }, now);
  const cold = scoreLead({ clickDepth: 1, country: "US", targetCountry: "JP", platform: "reddit", platformEvidence: null, repeatVisits: 0, dealValue: 0, lastVisitAt: now - 86400 * 60 }, now);
  assert.equal(warm.score, 100);
  assert.equal(warm.reasons.reduce((sum, reason) => sum + reason.points, 0), warm.score);
  assert.deepEqual(warm.reasons.map((reason) => reason.factor), ["depth", "country", "platform", "repeats", "value", "recency"]);
  assert.equal(cold.score, 5);
  assert.ok(warm.priority < cold.priority);
  assert.equal(warm.nextAction, "Follow up today");
  assert.equal(cold.nextAction, "Add to nurture");
});

test("FAQ confidence, frustration, urgency, and deal value independently gate replies", () => {
  const faq = "How does link tracking work?";
  const classify = (body, subject = "Question", value = 0, threshold = DEFAULT_THRESHOLD) => triageTicket(subject, body, value, threshold);
  const exact = classify(faq);
  assert.equal(exact.disposition, "auto_queued");
  assert.equal(exact.intent, "Attribution");
  assert.ok(exact.reply);
  assert.equal(classify("I need to investigate which clicks affect my custom integration.").disposition, "human_escalation");
  assert.equal(classify(faq, "Question", 0, 0.99).disposition, "human_escalation");
  assert.equal(classify(faq, "Very frustrated").sentiment, "frustrated");
  assert.equal(classify(faq, "Very frustrated").reply, null);
  assert.equal(classify(faq, "Urgent").urgency, "urgent");
  assert.equal(classify(faq, "Urgent").disposition, "human_escalation");
  assert.deepEqual(classify(faq, "Question", 5000).reasons, ["High-value ticket"]);
});

test("Topic overlap never qualifies as a FAQ match, even at the lowest confidence threshold", () => {
  const ticket = triageTicket("Help", "How do I edit my scheduled post?", 0, 0.5);
  assert.equal(ticket.intent, "Publishing");
  assert.equal(ticket.faq, null);
  assert.equal(ticket.confidence, 0);
  assert.equal(ticket.disposition, "human_escalation");
  assert.equal(ticket.reply, null);
  assert.equal(triageTicket("Help", "Which platforms can publish directly?", 0, 0.5).disposition, "auto_queued");
});

test("Negated urgency does not block a valid FAQ, but other urgent markers still escalate", () => {
  const classify = (subject, body = "How does link tracking work?") => triageTicket(subject, body, 0, DEFAULT_THRESHOLD);
  const routine = classify("Not urgent");
  assert.equal(routine.urgency, "normal");
  assert.equal(routine.disposition, "auto_queued");
  assert.equal(classify("Help", "This isn't an emergency.").urgency, "normal");
  assert.equal(classify("Not urgent, but I am locked out").urgency, "urgent");
  assert.equal(classify("Not urgent", "Please respond ASAP.").disposition, "human_escalation");
});

test("Negation never suppresses account security or payment risk", () => {
  const faq = "Can I publish directly to LinkedIn?";
  const security = triageTicket("No security code when connecting LinkedIn", faq, 0, 0.5);
  assert.equal(security.intent, "Account access / security");
  assert.equal(security.urgency, "urgent");
  assert.equal(security.disposition, "human_escalation");
  assert.equal(security.reply, null);
  const payment = triageTicket("Not urgent, no payment confirmation", faq, 0, 0.5);
  assert.equal(payment.intent, "Billing");
  assert.equal(payment.urgency, "high");
  assert.equal(payment.disposition, "human_escalation");
});
