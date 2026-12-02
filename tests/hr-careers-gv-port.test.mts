// Careers parity with GrowthValley: the "Closed" job status, every status
// email template, the Round 2 Google client checks and manual interviews in
// the company time zone.
// Run: node --test tests/hr-careers-gv-port.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { JOB_STATUS_LABELS, jobStatusOf } from "../src/lib/careers-shared.ts";
import { emptyCareerValues, readCareerValues, toCareerValues, validateCareer, type CareerValues } from "../src/lib/careers-validation.ts";
import { APPLICATION_STATUSES, EMAIL_STATUSES } from "../src/lib/applications-validation.ts";
import { cleanExtras, emailDetails, statusEmailTemplate } from "../src/lib/application-status-emails.ts";
import { CLIENT_ID_ERROR, CLIENT_SECRET_ERROR, CLIENT_SECRET_MISSING, cleanGoogleClient } from "../src/lib/round2/google-client.ts";
import { INTERVIEW_ZONE_KEY, interviewStart, interviewZoneOf, todayInZone, zoneName } from "../src/lib/interview-zone.ts";

const job = (over: Partial<CareerValues>): CareerValues => ({ ...emptyCareerValues(), role: "React Developer", slug: "react-developer", ...over });

test("job status: published, draft or closed, with GrowthValley's badge texts", () => {
  assert.equal(jobStatusOf({ published: true }), "open");
  assert.equal(jobStatusOf({ published: true, closed: true }), "open");
  assert.equal(jobStatusOf({ published: false }), "draft");
  assert.equal(jobStatusOf({ published: false, closed: true }), "closed");
  assert.deepEqual(JOB_STATUS_LABELS, { open: "Published", draft: "Draft", closed: "Closed" });
});

test("the editor's Status choice saves a closed role (hidden, not published)", () => {
  const fd = new FormData();
  fd.set("jobStatus", "closed");
  const v = readCareerValues(fd);
  assert.equal(v.published, "");
  assert.equal(v.closed, "on");
  const r = validateCareer(job({ published: "", closed: "on" }), { requireSlug: true });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.value.published, false);
    assert.equal(r.value.closed, true);
  }
  // Published wins over closed; a draft has no closed flag.
  const open = validateCareer(job({ published: "on", closed: "on" }), { requireSlug: true });
  assert.ok(open.ok && open.value.published && !open.value.closed);
  const fd2 = new FormData();
  fd2.set("published", "on");
  assert.equal(readCareerValues(fd2).published, "on");
});

test("a closed role reads back as closed in the editor", () => {
  const r = validateCareer(job({ published: "", closed: "on" }), { requireSlug: true });
  assert.ok(r.ok);
  if (r.ok) assert.equal(toCareerValues({ ...r.value, order: 0 }).closed, "on");
});

test("every status has GrowthValley's email template, with Ukvalley Technologies", () => {
  const a = { id: "abc12345", name: "Asha", position: "React Developer", appliedOn: new Date("2026-11-01T10:00:00Z") };
  for (const s of APPLICATION_STATUSES) {
    const t = statusEmailTemplate(s, a);
    assert.ok(t.subject && t.message && t.closing, s);
    assert.doesNotMatch(`${t.subject}${t.message}${t.closing}`, /Growth Valley|GrowthValley/, s);
  }
  assert.equal(statusEmailTemplate("reviewing", a).subject, "Your Application Is Under Review: React Developer | Ukvalley Technologies");
  assert.equal(statusEmailTemplate("no-show", a).subject, "Missed Interview: React Developer | Ukvalley Technologies");
  assert.equal(statusEmailTemplate("offer-issued", a).subject, "Offer Letter: React Developer | Ukvalley Technologies");
  assert.equal(statusEmailTemplate("offer-accepted", a).closing, "Our HR team will share your joining details shortly.");
  assert.equal(statusEmailTemplate("offer-declined", a).closing, "You are welcome to apply again in the future.");
  assert.equal(statusEmailTemplate("not-joined", a).subject, "Joining Update: React Developer | Ukvalley Technologies");
  // As GrowthValley, only these statuses are emailed from the status form.
  assert.deepEqual([...EMAIL_STATUSES], ["shortlisted", "interview-scheduled", "rescheduled", "next-round", "on-hold", "selected", "rejected", "hired"]);
});

test("Round 2 Google client: GrowthValley's checks; empty fields go back to the API keys", () => {
  assert.deepEqual(cleanGoogleClient({ clientId: "", clientSecret: "" }, true), { value: { clientId: "", clientSecret: "", clear: true }, errors: {} });
  assert.equal(cleanGoogleClient({ clientId: "abc", clientSecret: "GOCSPX-123456789" }, false).errors.clientId, CLIENT_ID_ERROR);
  assert.equal(cleanGoogleClient({ clientId: "1-ab.apps.googleusercontent.com" }, false).errors.clientSecret, CLIENT_SECRET_MISSING);
  assert.deepEqual(cleanGoogleClient({ clientId: "1-ab.apps.googleusercontent.com" }, true).errors, {});
  assert.equal(cleanGoogleClient({ clientId: "1-ab.apps.googleusercontent.com", clientSecret: "short" }, true).errors.clientSecret, CLIENT_SECRET_ERROR);
});

test("manual interviews: the day and time are read in the zone saved with them", () => {
  // Saved before the zone was kept: India time.
  assert.equal(interviewZoneOf({}), "Asia/Kolkata");
  assert.equal(interviewStart("2026-12-01", "11:00")?.toISOString(), "2026-12-01T05:30:00.000Z");
  assert.equal(interviewStart("2026-12-01", "11:00", "Europe/London")?.toISOString(), "2026-12-01T11:00:00.000Z");
  assert.equal(interviewStart("2026-07-01", "11:00", "Europe/London")?.toISOString(), "2026-07-01T10:00:00.000Z");
  assert.equal(interviewStart("2026-02-30", "11:00", "UTC"), null);
  assert.equal(interviewStart("2026-12-01", "", "UTC"), null);
  assert.equal(zoneName("Asia/Kolkata"), "India time");
  assert.equal(todayInZone("UTC", new Date("2026-11-30T23:30:00Z")), "2026-11-30");
  assert.equal(todayInZone("Asia/Kolkata", new Date("2026-11-30T23:30:00Z")), "2026-12-01");
});

test("the zone stays with the interview details and shows in the email outside India", () => {
  const x = cleanExtras("interview-scheduled", { interviewDate: "2026-12-01", interviewTime: "11:00", [INTERVIEW_ZONE_KEY]: "Europe/London" });
  assert.equal(x[INTERVIEW_ZONE_KEY], "Europe/London");
  const a = { id: "abc12345", name: "Asha", position: "React Developer", appliedOn: new Date("2026-11-01T10:00:00Z") };
  const time = emailDetails("interview-scheduled", a, x).find(([k]) => k === "Interview Time")?.[1];
  assert.equal(time, "11:00 AM (Greenwich Mean Time)");
  const india = emailDetails("interview-scheduled", a, { ...x, [INTERVIEW_ZONE_KEY]: "Asia/Kolkata" }).find(([k]) => k === "Interview Time")?.[1];
  assert.equal(india, "11:00 AM");
  // Not an interview status: no zone kept.
  assert.equal(cleanExtras("hired", { [INTERVIEW_ZONE_KEY]: "UTC" })[INTERVIEW_ZONE_KEY], undefined);
});
