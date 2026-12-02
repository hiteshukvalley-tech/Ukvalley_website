// HR panel parity with GrowthValley (steps 1, 2, 4, 5): salary fit, the Apply
// form's new fields, Needs action rules, interview teams, calendar files, the
// hiring journey, the CSV export and Previous / Next. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboveText, fitOf, inr, parseRupees, rangeFromText, rangeOf, rupeesOf, salaryHint } from "../src/lib/salary-fit.ts";
import { readApplication, salaryOf, validateApplication, type ApplicationInput } from "../src/lib/applications-validation.ts";
import { NEEDS_ACTION_KEYS, NEEDS_ACTION_LABELS, istKey, isNeedsActionKey, needsActionFilter } from "../src/lib/needs-action-rules.ts";
import { durationLabel, durationOf, durationText, filledInterviewers, interviewersOf, readInterviewTeam, validateInterviewers } from "../src/lib/interview-team.ts";
import { buildInterviewIcs } from "../src/lib/interview-ics.ts";
import { journeyOf, stageOf } from "../src/lib/hiring-journey.ts";
import { applicationsCsv, interviewText } from "../src/lib/applications-export.ts";
import { applicantNeighbours } from "../src/lib/applicant-nav.ts";
import { cleanExtras, emailDetails } from "../src/lib/application-status-emails.ts";
import { BULK_EMAIL_STATUSES, BULK_STATUSES, isDateStatus } from "../src/lib/hiring-rules.ts";

test("salary: amounts are read the Indian way and ranges come from the salary text", () => {
  assert.equal(parseRupees("4,80,000"), 480000);
  assert.equal(parseRupees("4.8 LPA"), 480000);
  assert.equal(parseRupees("1.2 cr"), 12000000);
  assert.ok(Number.isNaN(parseRupees("40k")));
  assert.equal(parseRupees(""), null);
  assert.equal(rupeesOf("₹ 30,000"), 30000);
  assert.equal(rupeesOf("30k"), null);
  assert.deepEqual(rangeFromText("₹15,000 – ₹30,000 per month"), { min: 15000, max: 30000, period: "month" });
  assert.deepEqual(rangeFromText("3-5 LPA"), { min: 300000, max: 500000, period: "year" });
  assert.deepEqual(rangeFromText("Up to 30000"), { min: null, max: 30000, period: "month" });
  assert.equal(rangeFromText("Competitive"), null);
  assert.equal(inr(480000), "₹4,80,000");
  assert.match(salaryHint(30000, "month"), /₹30,000 a month · ≈ ₹3,60,000 a year/);
});

test("salary fit: within, above (refused) and above with the cap accepted; boxes win over the text", () => {
  const job = { salaryMin: 20000, salaryMax: 30000, salaryPeriod: "month" as const, salary: "3-5 LPA" };
  assert.deepEqual(rangeOf(job), { min: 20000, max: 30000, period: "month" });
  assert.equal(fitOf(job, 25000), "within");
  assert.equal(fitOf(job, 35000), "above");
  assert.equal(fitOf(job, 35000, true), "above_accepted");
  assert.equal(fitOf({}, 35000), null);
  assert.match(aboveText(job), /maximum salary offered for this role is ₹30,000 per month/);
});

const form = (o: Record<string, string>) => {
  const f = new FormData();
  const base = {
    name: "Asha Patil", email: "asha@example.com", phone: "+91 98765 43210", location: "Nashik", position: "React Developer",
    experience: "2–4 years", source: "LinkedIn", noticePeriod: "30 days", expectedSalary: "30,000", ...o,
  };
  for (const [k, v] of Object.entries(base)) f.set(k, v);
  return f;
};

test("apply form: notice period for non-freshers, expected salary always, the cap must be accepted", () => {
  const ok = readApplication(form({}));
  assert.deepEqual(validateApplication(ok), {});
  assert.equal(validateApplication(readApplication(form({ noticePeriod: "" }))).noticePeriod, "Select your notice period.");
  // Freshers skip the notice period.
  assert.equal(validateApplication(readApplication(form({ noticePeriod: "", experience: "Fresher (0–1 year)" }))).noticePeriod, undefined);
  assert.equal(validateApplication(readApplication(form({ expectedSalary: "" }))).expectedSalary, "Enter your expected salary.");
  const job = { salaryMax: 25000, salaryPeriod: "month" as const };
  assert.match(validateApplication(readApplication(form({})), { salary: job }).expectedSalary ?? "", /comfortable with up to ₹25,000 per month/);
  const accepted = readApplication(form({ acceptSalaryCap: "on" }));
  assert.equal(validateApplication(accepted, { salary: job }).expectedSalary, undefined);
  assert.deepEqual(salaryOf(accepted, job), { amount: 30000, period: "month", range: { min: null, max: 25000, period: "month" }, fit: "above_accepted" });
});

test("apply form: older submissions without the new fields still validate", () => {
  const v: ApplicationInput = {
    name: "Asha Patil", email: "asha@example.com", phone: "+91 98765 43210", location: "Nashik", position: "React Developer",
    experience: "2–4 years", joiningDate: "", portfolio: "", coverLetter: "", source: "LinkedIn",
  };
  assert.deepEqual(validateApplication(v), {});
});

test("needs action: six rules with GrowthValley's labels, filters built for 'now'", () => {
  assert.equal(NEEDS_ACTION_KEYS.length, 6);
  assert.equal(NEEDS_ACTION_LABELS.interview_done, "Interview time passed, no result yet");
  assert.ok(isNeedsActionKey("on_hold_long") && !isNeedsActionKey("nope"));
  const now = Date.parse("2026-11-30T12:00:00Z");
  const fresh = needsActionFilter("new_waiting", now) as { status: string; createdAt: { $lt: Date } };
  assert.equal(fresh.status, "new");
  assert.equal(fresh.createdAt.$lt.toISOString(), "2026-11-28T12:00:00.000Z");
  assert.equal((needsActionFilter("offer_no_reply", now) as { status: string }).status, "offer-issued");
  assert.ok("$expr" in needsActionFilter("interview_done", now));
  assert.equal(istKey(new Date("2026-11-30T12:00:00Z")), "2026-11-30T17:30");
});

test("interview team: rows, checks, JSON round trip and the older single interviewer", () => {
  const team = filledInterviewers([{ name: " Priya ", email: "PRIYA@ukvalley.com ", phone: "" }, { name: "", email: "", phone: "" }]);
  assert.deepEqual(team, [{ name: "Priya", email: "priya@ukvalley.com", phone: "" }]);
  assert.deepEqual(validateInterviewers([{ name: "", email: "x", phone: "" }]), {
    "interviewers.0.name": "Enter the interviewer's name.",
    // GrowthValley's exact text (validators/careerValidator.js interviewerFields)
    "interviewers.0.email": "Enter a valid email address (the calendar invite goes there).",
  });
  assert.deepEqual(interviewersOf({ interviewers: JSON.stringify(team) }), team);
  assert.deepEqual(interviewersOf({ interviewerName: "Old One", interviewerEmail: "old@x.com" }), [{ name: "Old One", email: "old@x.com", phone: "" }]);
  assert.equal(durationOf({ interviewDuration: "45" }), 45);
  assert.equal(durationOf({ interviewDuration: "7" }), 60);
  assert.equal(durationLabel(90), "1 h 30 min");
  assert.equal(durationText(90), "1 hour 30 minutes");
  const f = new FormData();
  f.set("interviewers", JSON.stringify(team));
  f.set("interviewDuration", "30");
  assert.deepEqual(readInterviewTeam(f), { interviewers: team, duration: 30 });
});

test("interview emails: the team is listed one row per interviewer, and mirrored for older readers", () => {
  const team = [{ name: "Priya", email: "priya@x.com", phone: "" }, { name: "Ravi", email: "ravi@x.com", phone: "123" }];
  const x = cleanExtras("interview-scheduled", { interviewDate: "2026-12-02", interviewTime: "15:30", interviewMode: "Phone", interviewers: JSON.stringify(team), interviewDuration: "45" });
  assert.equal(x.interviewerEmail, "priya@x.com");
  const rows = emailDetails("interview-scheduled", { id: "3f9a1c2b-0000", name: "Asha", position: "Dev", appliedOn: new Date() }, x);
  assert.deepEqual(rows.filter(([k]) => /^Interviewer|Duration/.test(k)), [["Duration", "45 minutes"], ["Interviewer 1", "Priya\npriya@x.com"], ["Interviewer 2", "Ravi\nravi@x.com\n123"]]);
});

test("calendar file: several attendees, reminders on a request, none on a cancel", () => {
  const base = {
    uid: "interview-1@ukvalley.com", sequence: 2, start: new Date("2026-12-02T10:00:00Z"), minutes: 45, summary: "Interview: Asha | Dev",
    description: "Line 1\nLine 2", location: "https://meet.google.com/abc", organizer: { name: "Ukvalley HR Team", email: "hr@ukvalley.com" },
    attendees: [{ name: "Priya", email: "priya@x.com" }, { name: "Ravi", email: "ravi@x.com" }],
  };
  const ics = buildInterviewIcs({ ...base, method: "REQUEST" });
  assert.match(ics, /METHOD:REQUEST/);
  assert.match(ics, /DTEND:20261202T104500Z/);
  assert.equal(ics.match(/ATTENDEE/g)?.length, 2);
  assert.equal(ics.match(/BEGIN:VALARM/g)?.length, 3);
  assert.match(ics, /DESCRIPTION:Line 1\\nLine 2/);
  const cancel = buildInterviewIcs({ ...base, method: "CANCEL" });
  assert.match(cancel, /STATUS:CANCELLED/);
  assert.doesNotMatch(cancel, /VALARM/);
});

test("hiring journey: five steps and the stage in a few words", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const steps = journeyOf({ status: "shortlisted", createdAt: new Date("2026-11-20T10:00:00Z") }, {
    ai: { status: "completed", score: 72, passing: 60 },
    booking: { status: "invited", open: true, expiresAt: "2026-12-05T00:00:00Z" },
    interview: null,
  }, now);
  assert.deepEqual(steps.map((s) => [s.key, s.state]), [["applied", "done"], ["ai", "done"], ["shortlist", "done"], ["round2", "waiting"], ["result", "todo"]]);
  assert.match(steps[1].text, /Score 72\/100 · above passing/);
  assert.equal(stageOf(steps).label.startsWith("Round 2: Link sent"), true);
  const rejected = journeyOf({ status: "rejected", createdAt: new Date() }, { ai: null, booking: null, interview: null }, now);
  assert.deepEqual(stageOf(rejected), { label: "Rejected", state: "problem" });
});

test("export: CSV with GrowthValley's columns, an interview line and admin links", () => {
  const app = {
    id: "3f9a1c2b-1111-2222-3333-444455556666", name: "=Asha", email: "asha@example.com", phone: "9876543210", position: "Dev",
    status: "rescheduled" as const, location: "Nashik", experience: "2–4 years", joiningDate: "", source: "LinkedIn", portfolio: "", coverLetter: "Hi, there",
    note: "", createdAt: new Date("2026-11-20T10:00:00Z"), resume: { name: "cv.pdf" }, expectedSalary: "₹30,000 per month", salaryFit: "within" as const,
    statusEmails: [{ status: "rescheduled" as const, sentAt: new Date("2026-11-25T10:00:00Z"), details: { interviewDate: "2026-12-02", interviewTime: "15:30", interviewMode: "Online" } }],
  };
  const csv = applicationsCsv([app], "https://ukvalley.com/");
  const [head, row] = csv.replace(/^﻿/, "").split("\r\n");
  assert.ok(head.startsWith("#,Application ID,Name,Email,Phone,Position applied,Status"));
  assert.match(row, /UKV-3F9A1C2B/);
  assert.match(row, /'=Asha/, "formula-looking text is defused");
  assert.match(row, /"Hi, there"/);
  assert.match(row, /Interview Rescheduled/);
  assert.match(row, /https:\/\/ukvalley\.com\/admin\/applications\/3f9a1c2b-1111-2222-3333-444455556666\/resume/);
  assert.equal(interviewText(app), "2 Dec 2026, 03:30 PM · Online");
  assert.match(interviewText({ ...app, interviewCancelled: { at: new Date("2026-11-26T00:00:00Z"), reason: "Position on hold" } }), /cancelled: Position on hold/);
});

test("previous / next: neighbours from the saved list, only panel addresses to go back to", () => {
  const raw = JSON.stringify({ items: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }], back: "/admin/applications/applicants?view=table" });
  assert.deepEqual(applicantNeighbours("b", raw), { prev: { id: "a", name: "A" }, next: { id: "c", name: "C" }, index: 1, total: 3, back: "/admin/applications/applicants?view=table" });
  assert.equal(applicantNeighbours("z", raw), null);
  assert.equal(applicantNeighbours("a", JSON.stringify({ items: [{ id: "a", name: "A" }], back: "https://evil.example" }))?.back, null);
});

test("bulk change: statuses that need a date are not offered; emails only for four statuses", () => {
  assert.ok(!BULK_STATUSES.includes("interview-scheduled") && !BULK_STATUSES.includes("next-round") && BULK_STATUSES.includes("rejected"));
  assert.deepEqual([...BULK_EMAIL_STATUSES], ["shortlisted", "on-hold", "selected", "rejected"]);
  assert.ok(isDateStatus("rescheduled") && !isDateStatus("shortlisted"));
});
