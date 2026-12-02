// Unit tests for the GrowthValley parity features of the AI interview module
// (templates, PDF report, shared report links, daily digest, automation,
// hard time limit, rate limiting). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import {
  BUILT_IN_TEMPLATES, TEMPLATE_FIELDS, mergeTemplateIntoOverride, templateOverride, templateProblems, templateSummary,
} from "../src/lib/ai-interview/interview-templates.ts";
import { PdfDoc, pdfText, textWidth, wrap } from "../src/lib/ai-interview/pdf.ts";
import { buildInterviewsPdf, fileSlug } from "../src/lib/ai-interview/report-pdf.ts";
import { MAX_SHARES, SHARE_TOKEN_RE, isShareable, shareRow, shareStatus, sharedReport } from "../src/lib/ai-interview/sharing-view.ts";
import { digestDue, digestEmpty, digestSubject, digestText, istDate } from "../src/lib/ai-interview/digest-text.ts";
import { makeLimiter } from "../src/lib/ai-interview/rate-limit.ts";
import { DEFAULT_AUTOMATION, DEFAULT_SETTINGS, automationOutcome, effectiveSettings, timeLimitEndsAt } from "../src/lib/ai-interview/types.ts";

// --- templates -----------------------------------------------------------------------------

test("templates: the built-in presets are complete and their weights add up to 100", () => {
  assert.equal(BUILT_IN_TEMPLATES.length, 3);
  assert.deepEqual(BUILT_IN_TEMPLATES.map((t) => t.builtInKey), ["fresher_technical", "experienced_technical", "sales_non_technical"]);
  for (const t of BUILT_IN_TEMPLATES) {
    assert.deepEqual(templateProblems(t.config), [], t.name);
    assert.equal(Object.keys(t.config.sectionWeights!).length, 6);
    assert.equal(Object.keys(t.config.criteriaWeights!).length, 6);
    // Every preset applies over the defaults without leaving anything unset.
    const s = effectiveSettings(DEFAULT_SETTINGS, t.config);
    assert.ok(s.fresher.focus.length > 0 && s.experienced.focus.length > 0);
  }
  assert.equal(BUILT_IN_TEMPLATES[2].config.mcqEnabled, false);
  assert.equal(BUILT_IN_TEMPLATES[2].config.sectionWeights!.technical, 0);
});

test("templates: only interview fields are kept, never the job's on/off switch", () => {
  const t = templateOverride({ enabled: false, questionCount: 8, autoSchedule: true, junk: 1, language: null, passingScore: 70 });
  assert.deepEqual(t, { questionCount: 8, passingScore: 70 });
  assert.deepEqual(templateOverride(null), {});
  assert.ok(!(TEMPLATE_FIELDS as readonly string[]).includes("enabled"));
});

test("templates: applying replaces the template's fields and keeps the rest of the job's override", () => {
  const merged = mergeTemplateIntoOverride(
    { enabled: false, durationMinutes: 40, sectionWeights: { ...DEFAULT_SETTINGS.sectionWeights, intro: 50 } },
    { questionCount: 12, sectionWeights: { ...DEFAULT_SETTINGS.sectionWeights, technical: 40 } }
  );
  assert.equal(merged.enabled, false); // the switch stays
  assert.equal(merged.durationMinutes, 40); // not in the template: stays
  assert.equal(merged.questionCount, 12);
  assert.equal(merged.sectionWeights!.technical, 40);
  assert.deepEqual(mergeTemplateIntoOverride(null, { passingScore: 50 }), { passingScore: 50 });
});

test("templates: weights that don't add up are refused; the list summary reads well", () => {
  assert.deepEqual(templateProblems({ criteriaWeights: { ...DEFAULT_SETTINGS.criteriaWeights, technical: 0 } }), ["Evaluation weights must add up to 100."]);
  assert.deepEqual(templateSummary({ questionCount: 10, durationMinutes: 25, passingScore: 55, mcqEnabled: true, mcqCount: 5, mcqMinutes: 5 }), ["10 questions", "25 min", "passing 55", "test 5 × 5 min"]);
  assert.deepEqual(templateSummary({ mcqEnabled: false }), ["no test"]);
});

// --- PDF ---------------------------------------------------------------------------------------

/** Every page's text, decompressed (for checking what is printed). */
function pdfStrings(buf: Buffer): string {
  const s = buf.toString("latin1");
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = s.indexOf("stream\n", at);
    if (start < 0) break;
    const end = s.indexOf("\nendstream", start);
    out.push(inflateSync(buf.subarray(start + 7, end)).toString("latin1"));
    at = end + 10;
  }
  return out.join("\n");
}

test("PDF: text is mapped to the built-in fonts' characters", () => {
  assert.equal(pdfText("Café – “ok” …"), "Café \u0096 \u0093ok\u0094 \u0085");
  assert.equal(pdfText("a → b ≥ c"), "a -> b >= c");
  assert.equal(pdfText("नमस्ते"), "??????");
  assert.equal(pdfText(null), "");
  assert.ok(Math.abs(textWidth("Hello", 10) - 22.78) < 0.01);
  assert.ok(textWidth("Hello", 10, true) > textWidth("Hello", 10));
});

test("PDF: wrapping keeps every word and each line within the width", () => {
  const text = "The candidate explained the trade-offs between caching strategies clearly and gave a concrete example from production.";
  const lines = wrap(text, 10, 120);
  assert.ok(lines.length > 2);
  for (const l of lines) assert.ok(textWidth(l, 10) <= 120, l);
  assert.equal(lines.join(" "), text);
  // A word longer than the line is broken rather than overflowing.
  for (const l of wrap("x".repeat(200), 10, 50)) assert.ok(textWidth(l, 10) <= 50);
  assert.deepEqual(wrap("a\nb", 10, 100), ["a", "b"]);
});

test("PDF: the file is well-formed (header, objects, cross-reference table, trailer)", () => {
  const doc = new PdfDoc({ title: "Test (report)", author: "Ukvalley" });
  for (let n = 0; n < 120; n++) doc.text(`Line ${n} with (parentheses) and a back\\slash`);
  assert.ok(doc.pageCount >= 2);
  const buf = doc.toBuffer((p, c) => `Page ${p} of ${c}`);
  const s = buf.toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
  assert.ok(s.slice(startxref).startsWith("xref"));
  // Each xref offset points at its object.
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, n) => assert.ok(s.slice(o).startsWith(`${n + 1} 0 obj`), `object ${n + 1}`));
  const text = pdfStrings(buf);
  assert.match(text, /\(Line 0 with \\\(parentheses\\\) and a back\\\\slash\) Tj/);
  assert.match(text, new RegExp(`Page 1 of ${doc.pageCount}`));
});

const NOW = new Date("2026-11-30T06:00:00Z");
function sampleInterview() {
  return {
    candidate: { name: "Asha Rao", email: "asha@example.com", phone: "+91 98000 00000", location: "Pune", experience: "2-3 years", currentCompany: "", skills: "", education: "", whatsappOptIn: false, timeZone: "Asia/Kolkata" },
    position: "Backend Developer",
    experienceType: "experienced" as const,
    mode: "video" as const,
    status: "completed" as const,
    schedule: { startsAt: NOW, closesAt: new Date(NOW.getTime() + 86400_000), version: 1 },
    startedAt: NOW,
    completedAt: new Date(NOW.getTime() + 25 * 60_000),
    createdAt: NOW,
    attempt: 1,
    questions: [
      { id: "q1", section: "technical" as const, text: "How do you design an index?", intent: "Knows trade-offs" },
      { id: "q1f", section: "technical" as const, text: "And for writes?", intent: "", followUpOf: "q1" },
      { id: "q2", section: "behavioral" as const, text: "Tell me about a disagreement.", intent: "Handles conflict" },
    ],
    answers: [
      { questionId: "q1", text: "I look at the query patterns first.", input: "speech" as const, startedAt: NOW, endedAt: NOW },
      { questionId: "q1f", text: "", input: "typed" as const, startedAt: NOW, endedAt: NOW, skipped: true },
    ],
    mcq: { questions: [{ id: "m1", question: "2+2?", options: ["3", "4"], correctIndex: 1, topic: "math" }], submittedAt: NOW, answers: { m1: 1 }, score: 100 },
    flags: [{ kind: "tab_hidden" as const, at: NOW }, { kind: "tab_hidden" as const, at: NOW }],
    evaluation: {
      state: "done" as const,
      attempts: 1,
      at: NOW,
      result: {
        overall: 72, passingScore: 60, recommendation: "recommended" as const, aiRecommendation: "recommended" as const, recommendationReason: "",
        criteria: Object.fromEntries(["technical", "problem_solving", "communication", "job_knowledge", "practical_experience", "behavioral"].map((k) => [k, { score: 70, evidence: `Evidence for ${k}` }])) as never,
        sections: { technical: 70 }, questions: [{ questionId: "q1", score: 7, comment: "Good start", evidence: "" }],
        technicalAssessment: "", communicationAssessment: "", problemSolvingAssessment: "",
        strengths: ["Clear thinking"], weaknesses: ["Little on writes"], skillGaps: [], training: [], summary: "Solid candidate.", caveats: [],
      },
    },
    hr: { comments: [{ by: "hr@example.com", at: NOW, text: "Private note" }], decisions: [{ kind: "shortlist" as const, by: "hr@example.com", at: NOW, note: "Strong" }], current: null },
    config: DEFAULT_SETTINGS,
  };
}

test("PDF report: HR's copy has the contact details and decision; the shared copy doesn't", () => {
  const i = sampleInterview();
  const hr = pdfStrings(buildInterviewsPdf([i], { company: "Ukvalley Technologies", by: "hr@example.com" }));
  assert.match(hr, /Asha Rao/);
  assert.match(hr, /asha@example\.com/);
  assert.match(hr, /HR decision/);
  assert.match(hr, /72\/100/);
  assert.match(hr, /Skipped by the candidate/);
  assert.match(hr, /downloaded by hr@example\.com/);
  const shared = pdfStrings(buildInterviewsPdf([{ ...i, candidate: { ...i.candidate, email: "", phone: "" }, hr: { comments: [], decisions: [], current: null } }], { company: "Ukvalley Technologies", shared: true }));
  assert.doesNotMatch(shared, /asha@example\.com/);
  assert.doesNotMatch(shared, /HR decision/);
  assert.doesNotMatch(shared, /Chosen:/); // no test answers in the shared copy
  assert.match(shared, /Multiple-choice test: 1 of 1 correct/);
  assert.equal(fileSlug("Asha Rao (Pune)"), "asha-rao-pune");
  assert.equal(fileSlug("!!!"), "candidate");
});

// --- shared report links ------------------------------------------------------------------------

test("shared links: status, who can be shared, and the list never carries the hash", () => {
  const future = new Date(Date.now() + 3600_000);
  assert.equal(shareStatus({ expiresAt: future }), "ok");
  assert.equal(shareStatus({ expiresAt: new Date(Date.now() - 1) }), "expired");
  assert.equal(shareStatus({ expiresAt: future, revokedAt: new Date() }), "revoked");
  assert.equal(shareStatus(null), "missing");
  assert.equal(isShareable({ status: "completed", answers: [] }), true);
  assert.equal(isShareable({ status: "expired", answers: [] }), false);
  assert.equal(isShareable({ status: "expired", answers: [{} as never] }), true);
  assert.equal(isShareable({ status: "scheduled", answers: [] }), false);
  const row = shareRow({ id: "s1", tokenHash: "secret", createdAt: new Date(), createdBy: "hr", expiresAt: future, includeRecording: false, views: 0 });
  assert.equal("tokenHash" in row, false);
  assert.equal(row.active, true);
  assert.ok(SHARE_TOKEN_RE.test("a".repeat(43)));
  assert.ok(!SHARE_TOKEN_RE.test("short"));
  assert.equal(MAX_SHARES, 20);
});

test("shared report: no email, phone, notes or HR decision; recordings only when included", () => {
  const i = sampleInterview();
  const r = sharedReport(i, { expiresAt: NOW, includeRecording: false }, [0, 1]);
  const json = JSON.stringify(r);
  assert.doesNotMatch(json, /asha@example|98000|Private note|Strong/);
  assert.equal(r.candidateName, "Asha Rao");
  assert.equal(r.evaluation?.overall, 72);
  assert.equal(r.evaluation?.recommendation, "Recommended for the next round");
  assert.deepEqual(r.transcript.map((t) => [t.number, t.followUp, t.skipped]), [[1, false, false], [1, true, true], [2, false, false]]);
  assert.equal(r.transcript[0].score, 7);
  // As GrowthValley shows it: pass / fail, criteria and sections out of 10, questions per section.
  assert.equal(r.evaluation?.result, "pass");
  assert.deepEqual(r.evaluation?.criteria[0], { label: r.evaluation?.criteria[0].label, weight: r.evaluation?.criteria[0].weight, score: 7, assessed: true, evidence: "Evidence for technical" });
  assert.deepEqual(r.evaluation?.sections, [{ label: "Technical knowledge", score: 7, percent: 70, questions: 1 }]);
  assert.deepEqual(r.test, { correct: 1, total: 1, auto: false });
  assert.deepEqual(r.flags, { count: 2, labels: ["Switched to another tab or window"], kinds: [{ label: "Switched to another tab or window", count: 2 }] });
  assert.deepEqual(r.recordings, []);
  assert.deepEqual(sharedReport(i, { expiresAt: NOW, includeRecording: true }, [0, 1]).recordings, [{ segment: 0 }, { segment: 1 }]);
});

// --- daily digest ----------------------------------------------------------------------------------

test("digest: due once a day at its hour, India time", () => {
  const at = (iso: string) => new Date(iso);
  // 03:29 UTC = 08:59 IST, 03:30 UTC = 09:00 IST.
  assert.equal(digestDue({ enabled: true, hour: 9, now: at("2026-11-30T03:29:00Z") }), false);
  assert.equal(digestDue({ enabled: true, hour: 9, now: at("2026-11-30T03:30:00Z") }), true);
  assert.equal(digestDue({ enabled: true, hour: 9, lastDate: "2026-11-30", now: at("2026-11-30T10:00:00Z") }), false);
  assert.equal(digestDue({ enabled: false, hour: 9, now: at("2026-11-30T10:00:00Z") }), false);
  assert.equal(istDate(at("2026-11-30T19:00:00Z")), "2026-12-01"); // 00:30 IST the next day
});

test("digest: subject and text list each group, and an empty day is detected", () => {
  const d = {
    completed: [{ name: "Asha", position: "Dev", score: 72 }],
    awaitingCount: 12,
    awaiting: [{ name: "Ravi", position: "QA", score: null }],
    noShows: [],
    expiring: [{ name: "Meera", position: "Sales", status: "scheduled", closesAt: new Date("2026-11-30T12:00:00Z") }],
  };
  assert.equal(digestSubject(d), "AI interviews today: 1 new, 12 awaiting decision, 1 due soon");
  const text = digestText(d, { company: "Ukvalley", panelUrl: "https://x/admin/ai-interviews/inbox" });
  assert.match(text, /Asha \(Dev\): 72\/100/);
  assert.match(text, /Ravi \(QA\): not scored yet/);
  assert.match(text, /… and 11 more/);
  assert.match(text, /No-shows in the last 24 hours \(0\): none/);
  assert.match(text, /Meera \(Sales\): not started, until 30 Nov, 5:30 pm \(IST\)/);
  assert.equal(digestEmpty(d), false);
  assert.equal(digestEmpty({ completed: [], awaitingCount: 0, awaiting: [], noShows: [], expiring: [] }), true);
});

// --- automation, time limit, rate limit -------------------------------------------------------------------

test("automation: shortlist at or above, needs review below; off by default; never both by accident", () => {
  assert.deepEqual(automationOutcome(DEFAULT_AUTOMATION, 95), { shortlist: false, needsReview: false, priority: false });
  assert.equal(DEFAULT_AUTOMATION.priorityOn, false);
  assert.equal(DEFAULT_AUTOMATION.priorityScore, 85);
  const rules = { shortlistOn: true, shortlistScore: 80, reviewOn: true, reviewScore: 50, priorityOn: true, priorityScore: 85 };
  assert.deepEqual(automationOutcome(rules, 80), { shortlist: true, needsReview: false, priority: false });
  assert.deepEqual(automationOutcome(rules, 85), { shortlist: true, needsReview: false, priority: true });
  assert.deepEqual(automationOutcome(rules, 79.9), { shortlist: false, needsReview: false, priority: false });
  assert.deepEqual(automationOutcome(rules, 49), { shortlist: false, needsReview: true, priority: false });
  assert.deepEqual(automationOutcome(rules, Number.NaN), { shortlist: false, needsReview: false, priority: false });
  // Too few answers to judge: never shortlisted or priority, but "Needs review" (GrowthValley).
  assert.deepEqual(automationOutcome(rules, 95, { insufficient: true }), { shortlist: false, needsReview: true, priority: false });
  assert.equal(DEFAULT_SETTINGS.practiceEnabled, true);
  assert.equal(DEFAULT_SETTINGS.faceCheck, true);
  assert.equal(DEFAULT_SETTINGS.hardTimeLimit, false);
});

test("hard time limit: duration plus grace after the first start, only when switched on", () => {
  const start = new Date("2026-11-30T10:00:00Z");
  assert.equal(timeLimitEndsAt({ hardTimeLimit: false, graceMinutes: 5, durationMinutes: 25 }, start), null);
  assert.equal(timeLimitEndsAt({ hardTimeLimit: true, graceMinutes: 5, durationMinutes: 25 }, null), null);
  assert.equal(timeLimitEndsAt({ hardTimeLimit: true, graceMinutes: 5, durationMinutes: 25 }, start)!.toISOString(), "2026-11-30T10:30:00.000Z");
});

test("rate limit: a sliding window per key", () => {
  const limited = makeLimiter(1000, 2);
  assert.equal(limited("a", 0), false);
  assert.equal(limited("a", 10), false);
  assert.equal(limited("a", 20), true);
  assert.equal(limited("b", 20), false); // other keys are separate
  assert.equal(limited("a", 1015), false); // the first one left the window
});
