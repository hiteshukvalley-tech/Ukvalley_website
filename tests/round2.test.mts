// Unit tests for Round 2 self-booking's pure logic (slots, conflicts, tokens,
// settings checks). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, cleanSettings, durationText, fill, isBookingToken, mergeSettings, roleKey, type Interviewer, type Round2Settings } from "../src/lib/round2/shared.ts";
import {
  canChange, changeUntil, clashWith, conflictReason, freeSlots, groupByDay, hoursOn, interviewerOrder, interviewersFor, isFree, isOver, linkExpired,
  interviewerIdsOn, jobMatches, personAvailable, possibleStarts, shownStatus, withJobIds, type Busy,
} from "../src/lib/round2/slots.ts";
import { addDays, tzLabel, weekdayOf, ymdIn, zonedTime } from "../src/lib/round2/timezone.ts";

const person = (over: Partial<Interviewer> = {}): Interviewer => ({
  id: "aaaaaa01", name: "Priya", email: "priya@ukvalley.com", phone: "", meetLink: "https://meet.google.com/abc", active: true, jobs: [], days: [], daysOff: [], dates: [], ...over,
});
const settings = (over: Partial<Round2Settings> = {}): Round2Settings => ({ ...DEFAULT_SETTINGS, interviewers: [person()], ...over });
const noBusy = (ids: string[]): Busy => ({ byId: new Map(ids.map((id) => [id, []])), all: [] });

// Monday 2026-12-07, 08:00 India time: every slot of that day is ahead.
const MON = "2026-12-07";
const at = (ymd: string, hm: string) => zonedTime(ymd, `${hm}:00`, "Asia/Kolkata").getTime();

test("time zone helpers: India wall clock and calendar days", () => {
  assert.equal(new Date(at(MON, "10:00")).toISOString(), "2026-12-07T04:30:00.000Z");
  assert.equal(ymdIn(at(MON, "23:30"), "Asia/Kolkata"), MON);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(weekdayOf(MON), "mon");
  assert.equal(tzLabel("Asia/Kolkata"), "India time");
  // A zone with daylight saving: 10:00 in London in summer is 09:00 UTC.
  assert.equal(zonedTime("2026-07-01", "10:00:00", "Europe/London").toISOString(), "2026-07-01T09:00:00.000Z");
});

test("possible starts: slot length plus break, inside the hours, after the notice", () => {
  const s = settings({ slotMinutes: 30, gapMinutes: 10, minNoticeHours: 0, daysAhead: 0, startDate: MON });
  const starts = possibleStarts(s, at(MON, "08:00"));
  const labels = starts.map((x) => new Date(x.start).toISOString());
  // 10:00–13:00 → 10:00, 10:40, 11:20, 12:00 (12:40 would end 13:10); 14:00–18:00 → 14:00 … 17:20.
  assert.equal(starts.filter((x) => x.min < 13 * 60).length, 4);
  assert.equal(starts[0].min, 600);
  assert.equal(starts[1].min, 640);
  assert.equal(starts.filter((x) => x.min >= 14 * 60).length, 6);
  assert.equal(labels[0], "2026-12-07T04:30:00.000Z");
  // Minimum notice of 3 hours from 09:30 drops everything before 12:30.
  const later = possibleStarts({ ...s, minNoticeHours: 3 }, at(MON, "09:30"));
  assert.ok(later.every((x) => x.min >= 12 * 60 + 30));
});

test("days off, special hours and the date window", () => {
  const s = settings({ blockedDates: [MON], specialDays: [{ date: "2026-12-12", ranges: [{ from: "09:00", to: "10:00" }] }] });
  assert.deepEqual(hoursOn(s, MON), []);
  assert.deepEqual(hoursOn(s, "2026-12-12"), [{ from: "09:00", to: "10:00" }]); // a Saturday opened
  assert.deepEqual(hoursOn(s, "2026-12-13"), []); // Sunday stays closed
  const w = possibleStarts(settings({ startDate: MON, endDate: "2026-12-08", daysAhead: 30, minNoticeHours: 0 }), at(MON, "08:00"));
  assert.deepEqual([...new Set(w.map((x) => x.day))], [MON, "2026-12-08"]);
});

test("interviewers: jobs by name (ignoring case and spaces), weekdays, days off, own hours", () => {
  const s = settings({ interviewers: [person({ id: "aaaaaa01", jobs: ["React  Developer"] }), person({ id: "aaaaaa02", email: "b@x.com" }), person({ id: "aaaaaa03", email: "c@x.com", active: false })] });
  assert.deepEqual(interviewersFor(s, "react developer").map((p) => p.id), ["aaaaaa01", "aaaaaa02"]);
  assert.deepEqual(interviewersFor(s, "Designer").map((p) => p.id), ["aaaaaa02"]);
  assert.equal(roleKey("  React   Developer "), "react developer");
  const p = person({ days: ["tue"], daysOff: ["2026-12-08"], dates: [{ date: "2026-12-10", ranges: [{ from: "15:00", to: "17:00" }] }] });
  assert.equal(personAvailable(p, MON, 600, 630), false); // not a Tuesday
  assert.equal(personAvailable(p, "2026-12-15", 600, 630), true); // a Tuesday
  assert.equal(personAvailable(p, "2026-12-08", 600, 630), false); // day off
  assert.equal(personAvailable(p, "2026-12-10", 900, 930), true); // own hours that date
  assert.equal(personAvailable(p, "2026-12-10", 600, 630), false);
});

test("free slots: a booking (with its break) takes the interviewer's time; one candidate at a time blocks everyone", () => {
  const a = person({ id: "aaaaaa01" });
  const b = person({ id: "aaaaaa02", email: "b@x.com" });
  const s = settings({ interviewers: [a, b], startDate: MON, daysAhead: 0, minNoticeHours: 0 });
  const starts = possibleStarts(s, at(MON, "08:00"));
  const ten = at(MON, "10:00");
  const busy: Busy = { byId: new Map([["aaaaaa01", [[ten, ten + 30 * 60_000]]], ["aaaaaa02", []]]), all: [[ten, ten + 30 * 60_000]] };
  const free = freeSlots(s, [a, b], starts, busy);
  assert.deepEqual(free[0].freeIds, ["aaaaaa02"]); // 10:00: only b
  assert.deepEqual(free[1].freeIds, ["aaaaaa01", "aaaaaa02"]); // 10:40: the 10-minute break has passed
  const one = freeSlots({ ...s, oneAtATime: true }, [a, b], starts, busy);
  assert.notEqual(one[0].start.getTime(), ten); // nobody may take 10:00 then
  // A busy time ending 10:35 blocks 10:40 with a 10-minute break.
  assert.equal(isFree([[ten, ten + 35 * 60_000]], ten + 40 * 60_000, ten + 70 * 60_000, 10 * 60_000), false);
  assert.equal(isFree([[ten, ten + 30 * 60_000]], ten + 40 * 60_000, ten + 70 * 60_000, 10 * 60_000), true);
});

test("slots grouped by day, and the least busy interviewer first", () => {
  const s = settings({ startDate: MON, daysAhead: 1, minNoticeHours: 0 });
  const free = freeSlots(s, s.interviewers, possibleStarts(s, at(MON, "08:00")), noBusy(["aaaaaa01"]));
  const days = groupByDay(free, "Asia/Kolkata");
  assert.equal(days.length, 2);
  assert.equal(days[0].day, MON);
  assert.equal(days[0].times[0].label, "10:00 AM");
  assert.deepEqual(interviewerOrder(["x", "y", "z"], new Map([["x", 2], ["y", 0], ["z", 1]])), ["y", "z", "x"]);
});

test("conflicts after HR changes the availability", () => {
  const start = new Date(at(MON, "10:00"));
  const end = new Date(at(MON, "10:30"));
  const s = settings();
  assert.equal(conflictReason(s, { start, end, interviewerId: "aaaaaa01" }), "");
  assert.equal(conflictReason({ ...s, blockedDates: [MON] }, { start, end, interviewerId: "aaaaaa01" }), "This day is now a day off.");
  assert.match(conflictReason({ ...s, week: { ...s.week, mon: [{ from: "14:00", to: "18:00" }] } }, { start, end, interviewerId: "aaaaaa01" }), /outside the interview hours/);
  assert.match(conflictReason({ ...s, interviewers: [person({ days: ["tue"] })] }, { start, end, interviewerId: "aaaaaa01" }), /no longer takes interviews on Mondays/);
  assert.match(conflictReason(s, { start, end, interviewerId: "gone0001" }), /removed/);
});

test("link and booking states: expiry, change limit, over", () => {
  const now = at(MON, "08:00");
  assert.equal(linkExpired({ status: "invited", expiresAt: new Date(now - 1) }, now), true);
  assert.equal(shownStatus({ status: "invited", expiresAt: new Date(now - 1) }, now), "expired");
  assert.equal(shownStatus({ status: "booked", expiresAt: new Date(now - 1) }, now), "booked");
  const b = { status: "booked", start: new Date(at(MON, "16:00")), end: new Date(at(MON, "16:30")) };
  assert.equal(changeUntil(b, 6)?.getTime(), at(MON, "10:00"));
  assert.equal(canChange(b, 6, now), true);
  assert.equal(canChange(b, 9, now), false);
  assert.equal(isOver(b, at(MON, "16:31")), true);
  assert.equal(isOver({ status: "booked", start: new Date(at(MON, "10:00")) }, at(MON, "15:00")), false);
  assert.equal(isOver({ status: "booked", start: new Date(at(MON, "10:00")) }, at(MON, "16:01")), true);
});

test("HR time clash (one candidate at a time)", () => {
  const ten = at(MON, "10:00");
  const items = [{ name: "Asha", start: ten, end: ten + 30 * 60_000 }];
  assert.equal(clashWith(items, ten + 35 * 60_000, ten + 60 * 60_000, 10 * 60_000)?.name, "Asha");
  assert.equal(clashWith(items, ten + 40 * 60_000, ten + 60 * 60_000, 10 * 60_000), null);
});

test("tokens: only 43 URL-safe characters pass", () => {
  assert.equal(isBookingToken("a".repeat(43)), true);
  assert.equal(isBookingToken("A_b-".repeat(10) + "xyz"), true);
  assert.equal(isBookingToken("a".repeat(42)), false);
  assert.equal(isBookingToken("a".repeat(42) + "/"), false);
  assert.equal(isBookingToken(undefined), false);
});

test("settings checks: every problem at once, cleaned values", () => {
  const ok = cleanSettings({ ...DEFAULT_SETTINGS, interviewers: [person()], enabled: true }, () => "newid001");
  assert.deepEqual(ok.errors, {});
  const bad = cleanSettings(
    {
      ...DEFAULT_SETTINGS,
      enabled: true,
      slotMinutes: 25,
      gapMinutes: 500,
      timezone: "Mars/Base",
      startDate: "2026-12-10",
      endDate: "2026-12-01",
      week: { ...DEFAULT_SETTINGS.week, mon: [{ from: "10:00", to: "12:00" }, { from: "11:00", to: "13:00" }], tue: [{ from: "14:00", to: "13:00" }] },
      blockedDates: ["2026-12-20"],
      specialDays: [{ date: "2026-12-20", ranges: [{ from: "10:00", to: "11:00" }] }],
      interviewers: [person({ meetLink: "" }), person({ id: "aaaaaa02", meetLink: "http://x" })],
    },
    () => "newid001"
  );
  for (const k of ["slotMinutes", "gapMinutes", "timezone", "endDate", "week.mon", "week.tue.0", "specialDays.0.date", "interviewers.1.email", "interviewers.1.meetLink", "meeting"]) {
    assert.ok(bad.errors[k], `expected an error for ${k}`);
  }
  const off = cleanSettings({ enabled: true, interviewers: [] });
  assert.ok(off.errors.interviewers);
  // A new interviewer without an id gets one; jobs are de-duplicated by name.
  const c = cleanSettings({ interviewers: [{ name: "A", email: "A@X.COM", jobs: ["Dev", "dev ", "QA"] }] }, () => "newid001");
  assert.equal(c.value.interviewers[0].id, "newid001");
  assert.equal(c.value.interviewers[0].email, "a@x.com");
  assert.deepEqual(c.value.interviewers[0].jobs, ["Dev", "QA"]);
  assert.equal(mergeSettings({ roundName: "HR round" }).week.mon.length, 2);
});

test("email text helpers", () => {
  assert.equal(fill("Hi {name}, {unknown}", { name: "Asha" }), "Hi Asha, {unknown}");
  assert.equal(durationText(30), "30 minutes");
  assert.equal(durationText(90), "1 hour 30 minutes");
  assert.equal(durationText(120), "2 hours");
});

test("busy times: every interviewer on an HR interview (the list and the older single field)", () => {
  const people = [person({ id: "aaaaaa01", email: "priya@ukvalley.com" }), person({ id: "aaaaaa02", email: "ravi@ukvalley.com" }), person({ id: "aaaaaa03", email: "c@x.com" })];
  const list = JSON.stringify([{ name: "Ravi", email: "Ravi@Ukvalley.com" }, { name: "Priya", email: "priya@ukvalley.com" }, { name: "Guest", email: "guest@x.com" }]);
  assert.deepEqual(interviewerIdsOn({ interviewers: list, interviewerEmail: "ravi@ukvalley.com" }, people).sort(), ["aaaaaa01", "aaaaaa02"]);
  assert.deepEqual(interviewerIdsOn({ interviewerName: "C", interviewerEmail: " C@X.com " }, people), ["aaaaaa03"]);
  assert.deepEqual(interviewerIdsOn({}, people), []);
  assert.deepEqual(interviewerIdsOn(undefined, people), []);
});

test("interviewers: jobs by id (careers slug), old names still match and migrate to ids", () => {
  const s = settings({ interviewers: [person({ id: "aaaaaa01", jobs: ["react-developer"] }), person({ id: "aaaaaa02", email: "b@x.com", jobs: ["QA  Engineer"] })] });
  // Renamed role: matched by its id.
  assert.deepEqual(interviewersFor(s, { id: "react-developer", title: "Frontend Developer" }).map((p) => p.id), ["aaaaaa01"]);
  assert.deepEqual(interviewersFor(s, { id: "qa-engineer", title: "qa engineer" }).map((p) => p.id), ["aaaaaa02"]);
  assert.equal(jobMatches("react-developer", { title: "react-developer-2" }), false);
  const m = withJobIds(s, [{ id: "react-developer", title: "Frontend Developer" }, { id: "qa-engineer", title: "QA Engineer" }]);
  assert.deepEqual(m.interviewers.map((p) => p.jobs), [["react-developer"], ["qa-engineer"]]);
  assert.equal(withJobIds(m, [{ id: "qa-engineer", title: "QA Engineer" }]), m);
});
