// Second-pass HR parity (Nov 2026): "link opened" from linkOpenedAt, and the company time zone
// in deadlines, the PDF report and the panel's labels. Run: node --test tests/hr-parity2-hr-workflow.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { isLinkOpened, linkOpenedAtOf } from "../src/lib/ai-interview/hr-view.ts";
import { buildInterviewsPdf } from "../src/lib/ai-interview/report-pdf.ts";
import { DEFAULT_SETTINGS, companyZone, endOfZoneDay, formatInZone, nextWorkingSlot, parseZoneLocal, zoneDay } from "../src/lib/ai-interview/types.ts";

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


// --- link opened ------------------------------------------------------------------------------

test("link opened: linkOpenedAt wins when it is set", () => {
  const at = new Date("2026-11-29T10:00:00Z");
  const later = new Date("2026-11-29T12:00:00Z");
  assert.equal(linkOpenedAtOf({ linkOpenedAt: at, consent: { at: later }, startedAt: later })?.getTime(), at.getTime());
  // A string (JSON) works too.
  assert.equal(linkOpenedAtOf({ linkOpenedAt: at.toISOString() })?.getTime(), at.getTime());
  assert.equal(isLinkOpened({ linkOpenedAt: at }), true);
});

test("link opened: older records fall back to the earliest sign (consent, device check, accommodation, start)", () => {
  const t1 = new Date("2026-11-29T09:00:00Z");
  const t2 = new Date("2026-11-29T09:05:00Z");
  const t3 = new Date("2026-11-29T09:10:00Z");
  assert.equal(linkOpenedAtOf({ consent: { at: t2 }, deviceCheck: { at: t1 }, startedAt: t3 })?.getTime(), t1.getTime());
  assert.equal(linkOpenedAtOf({ accommodation: { requestedAt: t3 } })?.getTime(), t3.getTime());
  assert.equal(linkOpenedAtOf({ consent: null }), null);
  assert.equal(isLinkOpened({ consent: null }), false);
  assert.equal(isLinkOpened({}), false);
  // An invalid linkOpenedAt is ignored, not trusted.
  assert.equal(linkOpenedAtOf({ linkOpenedAt: "not a date", startedAt: t2 })?.getTime(), t2.getTime());
  // A record with a sign but no time still counts as opened.
  assert.equal(isLinkOpened({ consent: {} }), true);
});

// --- company time zone ---------------------------------------------------------------------------

test("time zone: a deadline day ends at 11:59 pm in the company zone", () => {
  assert.equal(endOfZoneDay("2026-12-05", "Asia/Kolkata")?.toISOString(), "2026-12-05T18:29:00.000Z");
  assert.equal(endOfZoneDay("2026-12-05", "Europe/London")?.toISOString(), "2026-12-05T23:59:00.000Z");
  assert.equal(endOfZoneDay("2026-07-05", "Europe/London")?.toISOString(), "2026-07-05T22:59:00.000Z");
  assert.equal(endOfZoneDay("2026-02-30", "Asia/Kolkata"), null);
  assert.equal(companyZone({ timeZone: "Not/AZone" }), "Asia/Kolkata");
  assert.equal(companyZone(DEFAULT_SETTINGS), "Asia/Kolkata");
  assert.equal(companyZone({ timeZone: "America/New_York" }), "America/New_York");
});

test("time zone: a datetime-local value is read in the company zone, and the date picker's day matches", () => {
  assert.equal(parseZoneLocal("2026-11-24T11:00", "Asia/Kolkata")?.toISOString(), "2026-11-24T05:30:00.000Z");
  assert.equal(parseZoneLocal("2026-11-24T11:00", "America/New_York")?.toISOString(), "2026-11-24T16:00:00.000Z");
  assert.equal(parseZoneLocal("2026-11-24", "Asia/Kolkata"), null);
  // 8 pm in New York on 30 Nov is already 1 Dec in India.
  const d = new Date("2026-12-01T01:00:00Z");
  assert.equal(zoneDay(d, "America/New_York"), "2026-11-30");
  assert.equal(zoneDay(d, "Asia/Kolkata"), "2026-12-01");
});

test("time zone: auto-schedule finds working hours in the company zone", () => {
  const rules = { startHour: 10, endHour: 18, skipSundays: true, durationMinutes: 30, delayHours: 0 };
  // Mon 30 Nov 2026 06:00 UTC = 11:30 IST (working time) but 01:00 in New York (before 10 am there).
  const from = new Date("2026-11-30T06:00:00Z");
  assert.equal(nextWorkingSlot(from, { ...rules, timeZone: "Asia/Kolkata" }).toISOString(), "2026-11-30T06:00:00.000Z");
  assert.equal(nextWorkingSlot(from, { ...rules, timeZone: "America/New_York" }).toISOString(), "2026-11-30T15:00:00.000Z");
});

test("PDF report: times are written in the interview's company zone, with the zone named", () => {
  const i = sampleInterview();
  const india = pdfStrings(buildInterviewsPdf([i], { company: "Ukvalley Technologies" }));
  assert.ok(india.includes("IST\\)"));
  const ny = { ...i, config: { ...DEFAULT_SETTINGS, timeZone: "America/New_York" } };
  const text = pdfStrings(buildInterviewsPdf([ny], { company: "Ukvalley Technologies" }));
  assert.ok(!text.includes("IST"));
  const zone = /\(([^)]+)\)$/.exec(formatInZone(NOW, "America/New_York"))![1];
  assert.ok(text.includes(zone), zone);
  // The footer can name another zone (the global setting).
  const footer = pdfStrings(buildInterviewsPdf([i], { company: "Ukvalley Technologies", timeZone: "Europe/London" }));
  assert.ok(footer.includes("IST\\)")); // the rows: the interview's own zone
  assert.ok(footer.includes(/\(([^)]+)\)$/.exec(formatInZone(new Date(), "Europe/London"))![1]));
});
