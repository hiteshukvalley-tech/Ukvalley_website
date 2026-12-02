// HR applications parity with GrowthValley (second pass): the hiring journey's AI step
// (result, review flag, HR's "Next round", links to the AI interview / Round 2 booking), the
// "Stage" words of a scored AI interview, and the "AI score from" box. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { journeyOf, stageOf } from "../src/lib/hiring-journey.ts";
import { aiMinValue } from "../src/lib/applications-ai-shared.ts";

const now = Date.parse("2026-11-30T12:00:00Z");
const app = (status: Parameters<typeof journeyOf>[0]["status"]) => ({ status, createdAt: new Date("2026-11-20T10:00:00Z") });

test("journey: a scored AI interview uses its own result, review flag and id", () => {
  const steps = journeyOf(app("new"), {
    ai: { id: "iv1", status: "completed", score: 55, passing: 50, result: "fail", needsReview: true },
    booking: null,
    interview: null,
  }, now);
  const ai = steps[1];
  assert.equal(ai.state, "problem");
  assert.equal(ai.text, "Score 55/100 · below passing · needs review");
  assert.equal(ai.interviewId, "iv1");
  // Nothing later is under way: the stage is the AI result in words.
  assert.deepEqual(stageOf(steps), { label: "AI interview below passing · needs review", state: "problem" });
});

test("journey: too few answers, a failed scoring and an expired interview with a score", () => {
  const few = journeyOf(app("new"), { ai: { status: "completed", score: 20, result: "insufficient" }, booking: null, interview: null }, now);
  assert.match(few[1].text, /too few answers/);
  assert.equal(stageOf(few).label, "AI interview: too few answers");
  const failed = journeyOf(app("new"), { ai: { status: "completed", score: null, scoring: "failed" }, booking: null, interview: null }, now);
  assert.equal(failed[1].text, "Completed · scoring failed");
  assert.equal(failed[1].state, "current");
  const expired = journeyOf(app("new"), { ai: { status: "expired", score: 81, passing: 60 }, booking: null, interview: null }, now);
  assert.equal(expired[1].state, "done");
  assert.equal(stageOf(expired).label, "AI interview passed");
});

test("journey: HR's Next round on the AI interview counts as shortlisted", () => {
  const steps = journeyOf(app("new"), { ai: { status: "completed", score: 70, passing: 60, decision: "next_round" }, booking: null, interview: null }, now);
  assert.deepEqual([steps[2].state, steps[2].text], ["done", "Next round"]);
  const plain = journeyOf(app("shortlisted"), { ai: null, booking: null, interview: null }, now);
  assert.equal(plain[2].text, "Yes");
  assert.equal(plain[1].interviewId, undefined);
});

test("journey: the Round 2 step carries its booking id (links to the booking card)", () => {
  const steps = journeyOf(app("shortlisted"), {
    ai: null,
    booking: { id: "b1", status: "invited", open: true, expiresAt: "2026-12-05T00:00:00Z" },
    interview: null,
  }, now);
  assert.equal(steps[3].bookingId, "b1");
  assert.equal(steps[3].state, "waiting");
  const none = journeyOf(app("shortlisted"), { ai: null, booking: null, interview: null }, now);
  assert.equal(none[3].bookingId, undefined);
  assert.equal(none[3].text, "Link not sent yet");
});

test("AI score from: a whole number 0–100, or empty for any", () => {
  assert.equal(aiMinValue(""), "");
  assert.equal(aiMinValue("  "), "");
  assert.equal(aiMinValue("72.6"), "73");
  assert.equal(aiMinValue("150"), "100");
  assert.equal(aiMinValue("-5"), "0");
  assert.equal(aiMinValue("abc"), "0");
});
