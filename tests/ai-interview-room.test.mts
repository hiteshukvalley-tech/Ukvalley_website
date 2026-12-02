// Unit tests for the GrowthValley-parity interview room rules: spoken vs typed
// answers, the integrity rating, follow-up questions, the hard time limit,
// the test's time-out, the face check's reading sweeps and the interview
// language. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareSpoken, isAnswerSource, rewrittenNote, typedShareOf } from "../src/lib/ai-interview/answer-check.ts";
import { INTEGRITY_POINTS, integrityOf, integrityText } from "../src/lib/ai-interview/integrity.ts";
import { followUpBudget, followUpPending, interviewEndsAt, mayFollowUp, spokenTurnText, testTimedOut } from "../src/lib/ai-interview/rules.ts";
import { countSweeps } from "../src/lib/ai-interview/face-math.ts";
import {
  CLIENT_FLAG_KINDS, PRACTICE_QUESTIONS, cheatFlagLabel, consentItemsFor, languageOf, speechLangOf, type CheatFlagKind,
} from "../src/lib/ai-interview/types.ts";

const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");

// --- answer check -------------------------------------------------------------------------------

test("answer check: share of the final words that were not heard", () => {
  assert.equal(typedShareOf("hello world", "hello world"), 0);
  assert.equal(typedShareOf("hello", "hello world"), 50);
  assert.equal(typedShareOf("", ""), 0);
  // Case, punctuation and repeated words are matched fairly.
  assert.equal(typedShareOf("I like it, I like it", "i LIKE it. I like IT!"), 0);
});

test("answer check: a mostly rewritten spoken answer is flagged; small corrections are not", () => {
  const spoken = words(30, "s");
  assert.equal(compareSpoken(spoken, spoken, "speech")?.rewritten, false);
  // 30 spoken + 2 corrections: fine.
  assert.equal(compareSpoken(spoken, `${spoken} fixed typo`, "mixed")?.rewritten, false);
  // Replaced by other text: 30 new words, nothing in common.
  const replaced = compareSpoken(spoken, words(30, "t"), "mixed");
  assert.equal(replaced?.typedShare, 100);
  assert.equal(replaced?.rewritten, true);
  // Short answers are never flagged.
  assert.equal(compareSpoken("a b", words(10, "x"), "mixed")?.rewritten, false);
  // Nothing heard and typed: nothing to compare...
  assert.equal(compareSpoken("", words(30), "typed"), null);
  assert.equal(compareSpoken("", words(30), "speech"), null);
  // ...unless other answers were spoken in this interview: then judged as 100% typed.
  const typed = compareSpoken("", words(30), "typed", { speechWorked: true });
  assert.deepEqual(typed, { typedShare: 100, extraWords: 30, typedOnly: true, rewritten: true });
  assert.equal(compareSpoken("", words(10), "typed", { speechWorked: true })?.rewritten, false);
  assert.match(rewrittenNote(replaced!, 3, false), /^Question 3: 100% of the answer was not in what was spoken$/);
  assert.match(rewrittenNote(typed!, 2, true), /^Question 2 \(follow-up\): typed without speaking \(30 words\)/);
  assert.ok(isAnswerSource("mixed") && !isAnswerSource("voice"));
});

// --- integrity ------------------------------------------------------------------------------------

test("integrity: clean, minor and serious from the warnings, long absences weigh double", () => {
  assert.equal(integrityOf([]).level, "clean");
  assert.equal(integrityOf([{ kind: "reconnected" }, { kind: "face_check_off" }, { kind: "ai_voice_browser" }, { kind: "resumed" }]).level, "clean");
  assert.equal(integrityOf([{ kind: "tab_hidden" }, { kind: "tab_hidden" }]).points, 2);
  assert.equal(integrityOf([{ kind: "tab_hidden", durationSec: 45 }]).points, 2);
  assert.equal(integrityOf([{ kind: "paste" }]).level, "minor");
  const bad = integrityOf([{ kind: "paste" }, { kind: "paste" }, { kind: "multiple_faces" }]);
  assert.equal(bad.level, "serious");
  assert.equal(bad.points, 10);
  assert.equal(bad.reasons[0].kind, "paste");
  assert.match(integrityText(bad), /^Serious concerns: Pasted \(or tried to paste\) text into an answer \(2×\), More than one face/);
  // Every flag kind has points and a label.
  for (const k of Object.keys(cheatFlagLabel) as CheatFlagKind[]) assert.equal(typeof INTEGRITY_POINTS[k], "number", k);
  // The page may not send the server's own flags.
  assert.ok(!CLIENT_FLAG_KINDS.includes("answer_rewritten") && !CLIENT_FLAG_KINDS.includes("resumed"));
});

// --- follow-ups -------------------------------------------------------------------------------------

test("follow-ups: half the main questions, HR's limit, one per question, within 85% of the time", () => {
  assert.equal(followUpBudget(10), 5);
  assert.equal(followUpBudget(7), 4);
  assert.equal(followUpBudget(10, 3), 3);
  assert.equal(followUpBudget(4, 9), 2);
  assert.equal(followUpBudget(10, 0), 0);
  const start = new Date("2026-11-30T10:00:00Z");
  const base = { skipped: false, isFollowUp: false, answer: "I built it", startedAt: start, now: new Date(start.getTime() + 60_000), durationMinutes: 20, mainQuestions: 10, followUpsSoFar: 0, followUpsHere: 0, maxFollowUps: 5 };
  assert.equal(mayFollowUp(base), true);
  assert.equal(mayFollowUp({ ...base, skipped: true }), false);
  assert.equal(mayFollowUp({ ...base, isFollowUp: true }), false);
  assert.equal(mayFollowUp({ ...base, answer: "ok" }), false);
  assert.equal(mayFollowUp({ ...base, answer: "yes" }), true);
  assert.equal(mayFollowUp({ ...base, followUpsHere: 1 }), false);
  assert.equal(mayFollowUp({ ...base, followUpsSoFar: 5 }), false);
  // 85% of 20 minutes = 17 minutes.
  assert.equal(mayFollowUp({ ...base, now: new Date(start.getTime() + 16.9 * 60_000) }), true);
  assert.equal(mayFollowUp({ ...base, now: new Date(start.getTime() + 17 * 60_000) }), false);
  // Waiting for a follow-up: 30 seconds at most.
  const at = new Date("2026-11-30T10:00:00Z");
  assert.equal(followUpPending(at, at.getTime() + 29_000), true);
  assert.equal(followUpPending(at, at.getTime() + 30_000), false);
  assert.equal(followUpPending(null), false);
});

// --- hard time limit and the test --------------------------------------------------------------------

test("time limit: counted from the first question asked (or the test), not from Start", () => {
  const cfg = { hardTimeLimit: true, graceMinutes: 5, durationMinutes: 20 };
  const asked = new Date("2026-11-30T10:10:00Z");
  assert.equal(interviewEndsAt(cfg, { questions: [{}, {}] }), null);
  assert.equal(interviewEndsAt(cfg, { questions: [{ askedAt: new Date("2026-11-30T10:12:00Z") }, { askedAt: asked }] })!.toISOString(), "2026-11-30T10:35:00.000Z");
  assert.equal(interviewEndsAt(cfg, { questions: [], mcq: { startedAt: asked } })!.toISOString(), "2026-11-30T10:35:00.000Z");
  assert.equal(interviewEndsAt({ ...cfg, hardTimeLimit: false }, { questions: [{ askedAt: asked }] }), null);
});

test("test time-out: believed from the page only near the deadline; always after the 60 s grace", () => {
  const end = new Date("2026-11-30T10:00:00Z");
  assert.equal(testTimedOut(end, false, end.getTime() - 60_000), false);
  assert.equal(testTimedOut(end, true, end.getTime() - 60_000), false);
  assert.equal(testTimedOut(end, true, end.getTime() - 4_000), true);
  assert.equal(testTimedOut(end, false, end.getTime() + 61_000), true);
  assert.equal(testTimedOut(end, "system", end.getTime()), true);
  assert.equal(testTimedOut(null, true), false);
});

test("AI voice text: the greeting first, then \"Next question.\", nothing before a follow-up", () => {
  assert.equal(spokenTurnText("Hello Asha.", 0, 1, false, "Tell me about you."), "Hello Asha. Tell me about you.");
  assert.equal(spokenTurnText("Hello Asha.", 1, 1, true, "Why?"), "Why?");
  assert.equal(spokenTurnText("Hello Asha.", 2, 2, false, "Next one?"), "Next question. Next one?");
  assert.equal(spokenTurnText("", 0, 1, false, "First?"), "First?");
});

// --- face check -----------------------------------------------------------------------------------

test("face check: reading sweeps are a slow drift and a quick jump back", () => {
  const samples: { t: number; h: number }[] = [];
  let t = 0;
  for (let line = 0; line < 4; line++) {
    for (let k = 0; k <= 10; k++) samples.push({ t: (t += 150), h: k * 0.04 }); // drift right 0.4 over 1.5 s
    samples.push({ t: (t += 150), h: 0 }); // jump back
  }
  assert.deepEqual(countSweeps(samples), { pos: 4, neg: 0 });
  // Still eyes: nothing.
  assert.deepEqual(countSweeps(Array.from({ length: 50 }, (_, i) => ({ t: i * 200, h: 0.1 }))), { pos: 0, neg: 0 });
});

// --- language and consent ----------------------------------------------------------------------------

test("language: en / hi / hinglish from the saved tag, with the speech language and practice question", () => {
  assert.equal(languageOf("en-IN"), "en");
  assert.equal(languageOf("hi-IN"), "hi");
  assert.equal(languageOf("hinglish"), "hinglish");
  assert.equal(languageOf(""), "en");
  assert.equal(speechLangOf("en-US"), "en-US");
  assert.equal(speechLangOf("hi"), "hi-IN");
  assert.equal(speechLangOf("hinglish"), "en-IN");
  assert.match(PRACTICE_QUESTIONS.hinglish, /^Kal aapne/);
});

test("consent: the face check is asked only when it is on; a written interview records nothing", () => {
  assert.deepEqual(consentItemsFor("text", true), ["ai", "storage"]);
  assert.ok(consentItemsFor("video", true).includes("face_check"));
  assert.ok(!consentItemsFor("video", false).includes("face_check"));
});

// --- welcome / ready screens (GrowthValley's publicView: mcq, attemptsLeft) ----------------------

test("welcome: the test is announced from the settings before it is prepared, then from the prepared test", async () => {
  const { welcomeMcq } = await import("../src/lib/ai-interview/rules.ts");
  const config = { mcqEnabled: true, mcqCount: 5, mcqMinutes: 6 };
  assert.deepEqual(welcomeMcq({ config }), { count: 5, minutes: 6 });
  assert.equal(welcomeMcq({ config: { ...config, mcqEnabled: false } }), null);
  assert.equal(welcomeMcq({ config: { ...config, mcqCount: 0 } }), null);
  assert.deepEqual(welcomeMcq({ config, mcq: { questions: [1, 2, 3] } }), { count: 3, minutes: 6 });
  // Prepared without test questions: no test is announced.
  assert.equal(welcomeMcq({ config, mcq: { questions: [] } }), null);
});

test("ready: starts left = first start + resumes allowed − used (1 before the start = start once)", async () => {
  const { startsLeftOf } = await import("../src/lib/ai-interview/rules.ts");
  assert.equal(startsLeftOf({ resumes: 0, startedAt: null, config: { maxResumes: 0 } }), 1);
  assert.equal(startsLeftOf({ resumes: 0, startedAt: null, config: { maxResumes: 3 } }), 4);
  assert.equal(startsLeftOf({ resumes: 1, startedAt: new Date(), config: { maxResumes: 3 } }), 2);
  assert.equal(startsLeftOf({ resumes: 5, startedAt: new Date(), config: { maxResumes: 3 } }), 0);
});

test("resume: a break of more than 15 minutes is a new start, also with nothing new answered (GrowthValley)", async () => {
  const { resumeCounts, outOfStarts, INTERRUPTION_MS } = await import("../src/lib/ai-interview/rules.ts");
  const now = Date.parse("2026-11-30T10:00:00Z");
  const at = (msAgo: number) => new Date(now - msAgo);
  const base = { status: "interrupted" };
  // A quick reload or a short drop (GrowthValley's INTERRUPTION_MS): free.
  assert.equal(resumeCounts({ ...base, lastActivityAt: at(60_000) }, now), false);
  assert.equal(resumeCounts({ ...base, lastActivityAt: at(INTERRUPTION_MS) }, now), false);
  // Away longer: counts, whatever was answered (strict, as GrowthValley).
  assert.equal(resumeCounts({ ...base, lastActivityAt: at(INTERRUPTION_MS + 1000) }, now), true);
  // A running interview's room request after the break counts too (checkResume).
  assert.equal(resumeCounts({ status: "in_progress", lastActivityAt: at(INTERRUPTION_MS + 1000) }, now), true);
  assert.equal(resumeCounts({ status: "in_progress", lastActivityAt: at(60_000) }, now), false);
  // Not started yet (the first start), or closed: never counts.
  assert.equal(resumeCounts({ status: "scheduled", lastActivityAt: at(3600_000) }, now), false);
  assert.equal(resumeCounts({ status: "completed", lastActivityAt: at(3600_000) }, now), false);
  // Out of starts: only when a new start would be needed and none is left.
  const started = { status: "in_progress", startedAt: at(7200_000), config: { maxResumes: 1 } };
  assert.equal(outOfStarts({ ...started, resumes: 1, lastActivityAt: at(60_000) }, now), false);
  assert.equal(outOfStarts({ ...started, resumes: 1, lastActivityAt: at(3600_000) }, now), true);
  assert.equal(outOfStarts({ ...started, resumes: 0, lastActivityAt: at(3600_000) }, now), false);
});

test("starts allowed (maxStarts) when set, else resumes + the first start; used = first start + counted starts", async () => {
  const { startsAllowedOf, startsLeftOf, startsUsedOf } = await import("../src/lib/ai-interview/rules.ts");
  assert.equal(startsAllowedOf({ maxResumes: 3 }), 4);
  assert.equal(startsAllowedOf({ maxResumes: 0 }), 1);
  assert.equal(startsAllowedOf({ maxStarts: 2, maxResumes: 3 }), 2);
  assert.equal(startsAllowedOf({ maxStarts: 0 }), 1);
  assert.equal(startsUsedOf({ resumes: 0, startedAt: null }), 0);
  assert.equal(startsUsedOf({ resumes: 2, startedAt: new Date() }), 3);
  assert.equal(startsLeftOf({ resumes: 0, startedAt: null, config: { maxStarts: 1 } }), 1);
  assert.equal(startsLeftOf({ resumes: 1, startedAt: new Date(), config: { maxStarts: 2 } }), 0);
});
