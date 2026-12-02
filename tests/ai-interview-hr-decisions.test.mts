// Unit tests for the GrowthValley-parity HR side of AI interviews: the decision model
// (Next round / On hold / Not selected), what "Also set the application status" may do,
// and the deterministic score. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { DECISION_APP_STATUS, aiDecisionLabel, applicationMove, decisionBlocked, legacyCurrent } from "../src/lib/ai-interview/decision.ts";
import { evaluationOutcomeLabel, outcomeOf, scoreInterview } from "../src/lib/ai-interview/scoring.ts";
import { statusLabelOf } from "../src/lib/ai-interview/types.ts";
import { DEFAULT_TEMPLATES, EMAIL_ONLY_KINDS, NOTIFICATION_KINDS } from "../src/lib/ai-interview/templates.ts";

test("decisions: GrowthValley's labels and application statuses", () => {
  assert.deepEqual(aiDecisionLabel, { next_round: "Next round", hold: "On hold", reject: "Not selected" });
  assert.deepEqual(DECISION_APP_STATUS, { next_round: "shortlisted", hold: "on-hold", reject: "rejected" });
});

test("applicationMove: only from an early stage, or back from what this decision set", () => {
  assert.deepEqual(applicationMove({ decision: "next_round", appStatus: "new" }), { update: "shortlisted", reason: null });
  assert.deepEqual(applicationMove({ decision: "reject", appStatus: "on-hold" }), { update: "rejected", reason: null });
  assert.equal(applicationMove({ decision: "next_round", appStatus: "shortlisted" }).update, null);
  assert.match(applicationMove({ decision: "next_round", appStatus: "shortlisted" }).reason ?? "", /already/);
  // A later stage is never moved back...
  const later = applicationMove({ decision: "reject", appStatus: "interview-scheduled" });
  assert.equal(later.update, null);
  assert.match(later.reason ?? "", /later or final stage/);
  assert.equal(applicationMove({ decision: "hold", appStatus: "hired" }).update, null);
  // ...except a status this interview's earlier decision set (HR changing their mind).
  assert.equal(applicationMove({ decision: "next_round", appStatus: "rejected", applied: "rejected" }).update, "shortlisted");
  assert.match(applicationMove({ decision: "hold", appStatus: null }).reason ?? "", /no longer exists/);
  assert.match(applicationMove({ decision: null, appStatus: "new" }).reason ?? "", /cleared/);
});

test("decisions: only after the interview was taken", () => {
  assert.equal(decisionBlocked({ status: "completed" }), null);
  assert.equal(decisionBlocked({ status: "expired" }), null);
  assert.match(decisionBlocked({ status: "scheduled" }) ?? "", /after the candidate has taken/);
  assert.match(decisionBlocked({ status: "cancelled" }) ?? "", /cancelled/);
  assert.equal(decisionBlocked({ status: "cancelled", withdrawnAt: new Date(), startedAt: new Date() }), null);
  assert.match(decisionBlocked({ status: "cancelled", withdrawnAt: new Date() }) ?? "", /withdrew/);
});

test("older records: the last Shortlist / Next round / Reject in the log is the current decision", () => {
  const at = new Date("2026-11-20T10:00:00Z");
  assert.equal(legacyCurrent([]), null);
  assert.equal(legacyCurrent([{ kind: "reassess", by: "a", at }]), null);
  assert.equal(legacyCurrent([{ kind: "shortlist", by: "a", at, note: "x" }])?.decision, "next_round");
  assert.equal(legacyCurrent([{ kind: "shortlist", by: "a", at }, { kind: "reject", by: "b", at, note: "" }])?.decision, "reject");
});

test("score: criteria 0-10, uncovered left out and re-weighted, integer overall", () => {
  const all = (score: number) => [{ weight: 50, assessed: true, score }, { weight: 50, assessed: true, score }];
  assert.deepEqual(scoreInterview(all(7), 60), { overall: 70, coverage: 100, result: "pass", recommendation: "recommended" });
  // One half not covered: the other half alone (re-weighted).
  assert.deepEqual(scoreInterview([{ weight: 50, assessed: true, score: 9 }, { weight: 50, assessed: false, score: 0 }], 60), { overall: 90, coverage: 50, result: "pass", recommendation: "strongly_recommended" });
  assert.equal(scoreInterview([{ weight: 30, assessed: true, score: 6.66 }, { weight: 70, assessed: true, score: 3 }]).overall, 41);
});

test("score: under 50% coverage is 'Too few answers' with a borderline recommendation", () => {
  const r = scoreInterview([{ weight: 40, assessed: true, score: 10 }, { weight: 60, assessed: false, score: 0 }], 60);
  assert.equal(r.result, "insufficient");
  assert.equal(r.recommendation, "hold");
  assert.equal(evaluationOutcomeLabel.insufficient, "Too few answers");
  assert.equal(scoreInterview([], 60).result, "insufficient");
});

test("score: recommendation bands (strong ≥ max(80, pass+15), yes ≥ pass, maybe ≥ pass−10)", () => {
  const at = (n: number, pass = 60) => scoreInterview([{ weight: 1, assessed: true, score: n / 10 }], pass).recommendation;
  assert.equal(at(80), "strongly_recommended");
  assert.equal(at(79), "recommended");
  assert.equal(at(60), "recommended");
  assert.equal(at(59), "hold");
  assert.equal(at(50), "hold");
  assert.equal(at(49), "not_recommended");
  assert.equal(at(80, 70), "recommended", "pass 70: strong needs 85");
  assert.equal(at(85, 70), "strongly_recommended");
  assert.equal(outcomeOf({ overall: 59, passingScore: 60 }), "fail");
  assert.equal(outcomeOf({ overall: 10, passingScore: 60, result: "insufficient" }), "insufficient");
});

test("decision emails: GrowthValley texts, editable templates, email only, no long dashes", () => {
  for (const k of ["decision_next_round", "decision_hold", "decision_reject"] as const) {
    assert.ok(NOTIFICATION_KINDS.includes(k));
    assert.ok((EMAIL_ONLY_KINDS as readonly string[]).includes(k));
    assert.doesNotMatch(DEFAULT_TEMPLATES.email[k].body + DEFAULT_TEMPLATES.email[k].subject, /[—–]/);
  }
  assert.match(DEFAULT_TEMPLATES.email.decision_next_round.body, /selected for the next round/);
  assert.match(DEFAULT_TEMPLATES.email.decision_reject.subject, /^Update on your application/);
});

test("status label: withdrawn and retaken interviews", () => {
  assert.equal(statusLabelOf({ status: "cancelled", withdrawnAt: new Date() }), "Withdrawn");
  assert.equal(statusLabelOf({ status: "cancelled", retakenBy: "x" }), "Replaced by retake");
  assert.equal(statusLabelOf({ status: "cancelled" }), "Cancelled");
});
