// Company time zone, GrowthValley's deadline reminders and the "Continue your interview" email (pure parts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS, companyZone, deadlineReminderHours, deadlineReminderSendable, endOfDayAfter, endOfZoneDay, fromZoneWall,
  hoursBeforeText, inactiveMinutesOf, isWorkingSlot, nextWorkingSlot, parseDeadlineReminderHours, parseZoneLocal, toZoneWall,
  zoneDay, zoneHour, zoneOffsetMinutes,
} from "../src/lib/ai-interview/types.ts";
import { DEFAULT_TEMPLATES, EMAIL_ONLY_KINDS, NOTIFICATION_KINDS, WHATSAPP_VIA_REMINDER, renderTemplate } from "../src/lib/ai-interview/templates.ts";
import { digestDue, digestText, istDate } from "../src/lib/ai-interview/digest-text.ts";
import { sentWithDeadline } from "../src/lib/ai-interview/rules.ts";
import { TEMPLATE_FIELDS } from "../src/lib/ai-interview/interview-templates.ts";

test("zone offsets: India fixed, London with summer time", () => {
  assert.equal(zoneOffsetMinutes("Asia/Kolkata", new Date("2026-06-01T00:00:00Z")), 330);
  assert.equal(zoneOffsetMinutes("Europe/London", new Date("2026-01-15T12:00:00Z")), 0);
  assert.equal(zoneOffsetMinutes("Europe/London", new Date("2026-07-15T12:00:00Z")), 60);
  assert.equal(zoneOffsetMinutes("America/New_York", new Date("2026-01-15T12:00:00Z")), -300);
  const wall = new Date(Date.UTC(2026, 6, 15, 9, 0));
  assert.equal(fromZoneWall(wall, "Europe/London").toISOString(), "2026-07-15T08:00:00.000Z");
  assert.equal(toZoneWall(new Date("2026-07-15T08:00:00Z"), "Europe/London").getUTCHours(), 9);
  assert.equal(companyZone({ timeZone: "Nope/Zone" }), "Asia/Kolkata");
  assert.equal(companyZone(null), "Asia/Kolkata");
  assert.equal(DEFAULT_SETTINGS.timeZone, "Asia/Kolkata");
});

test("deadline: 11:59 pm in the company zone, India by default", () => {
  const from = new Date("2026-11-30T10:00:00Z");
  assert.equal(endOfDayAfter(from, 3).toISOString(), "2026-12-03T18:29:00.000Z");
  assert.equal(endOfDayAfter(from, 3, "Europe/London").toISOString(), "2026-12-03T23:59:00.000Z");
  assert.equal(endOfDayAfter(new Date("2026-07-01T10:00:00Z"), 1, "Europe/London").toISOString(), "2026-07-02T22:59:00.000Z");
  assert.equal(endOfZoneDay("2026-12-05")?.toISOString(), "2026-12-05T18:29:00.000Z");
  assert.equal(endOfZoneDay("2026-12-05", "America/New_York")?.toISOString(), "2026-12-06T04:59:00.000Z");
  assert.equal(endOfZoneDay("2026-02-30"), null);
  assert.equal(parseZoneLocal("2026-11-24T11:00")?.toISOString(), "2026-11-24T05:30:00.000Z");
  assert.equal(parseZoneLocal("2026-11-24T11:00", "UTC")?.toISOString(), "2026-11-24T11:00:00.000Z");
  assert.equal(parseZoneLocal("tomorrow"), null);
  // A deadline link counts as "sent with a deadline" in its own zone only.
  const ny = endOfDayAfter(from, 2, "America/New_York");
  assert.equal(sentWithDeadline({ closesAt: ny }, "America/New_York"), true);
  assert.equal(sentWithDeadline({ closesAt: ny }), false);
  assert.equal(sentWithDeadline({ closesAt: endOfDayAfter(from, 2) }), true);
});

test("working slots follow the company zone", () => {
  const rules = { startHour: 10, endHour: 18, skipSundays: true, durationMinutes: 25 };
  // Monday 30 Nov 2026, 07:00 UTC = 12:30 IST, 07:00 London.
  const from = new Date("2026-11-30T07:00:00Z");
  assert.equal(nextWorkingSlot(from, { ...rules, delayHours: 0 }).toISOString(), "2026-11-30T07:00:00.000Z");
  assert.equal(nextWorkingSlot(from, { ...rules, delayHours: 0, timeZone: "Europe/London" }).toISOString(), "2026-11-30T10:00:00.000Z");
  assert.ok(isWorkingSlot(new Date("2026-11-30T10:00:00Z"), { ...rules, timeZone: "Europe/London" }));
  assert.ok(!isWorkingSlot(new Date("2026-11-30T08:00:00Z"), { ...rules, timeZone: "Europe/London" }));
});

test("deadline reminders: GrowthValley's offsets and send rule", () => {
  assert.deepEqual(DEFAULT_SETTINGS.reminderHoursBeforeDeadline, [24, 1]);
  assert.deepEqual(deadlineReminderHours(undefined), [24, 1]);
  assert.deepEqual(deadlineReminderHours([1, 24, 24, 0, 200, 2.5, "48"]), [48, 24, 1]);
  assert.deepEqual(parseDeadlineReminderHours("24, 1").value, [24, 1]);
  assert.deepEqual(parseDeadlineReminderHours("").value, []);
  assert.ok(parseDeadlineReminderHours("24, x").error);
  assert.ok(parseDeadlineReminderHours("500").error);
  // GrowthValley: up to 5 reminder times.
  assert.equal(parseDeadlineReminderHours("1, 2, 3, 4, 5").error, undefined);
  assert.ok(parseDeadlineReminderHours("1, 2, 3, 4, 5, 6").error);
  assert.equal(parseDeadlineReminderHours("1, 2, 3, 4, 5, 6").value.length, 5);
  const deadline = new Date("2026-12-03T18:29:00Z");
  const h = (n: number) => new Date(deadline.getTime() - n * 3600_000);
  assert.equal(deadlineReminderSendable(24, h(30), deadline), true);
  assert.equal(deadlineReminderSendable(24, h(29), deadline), false);
  assert.equal(deadlineReminderSendable(1, h(3), deadline), true);
  assert.equal(deadlineReminderSendable(1, h(2.5), deadline), false);
  assert.equal(hoursBeforeText(1), "1 hour");
  assert.equal(hoursBeforeText(24), "24 hours");
  assert.equal(hoursBeforeText(48), "2 days");
  assert.equal(hoursBeforeText(36), "36 hours");
});

test("continue your interview: GrowthValley template, 30 minutes by default, WhatsApp via the reminder", () => {
  assert.ok(NOTIFICATION_KINDS.includes("continue"));
  assert.ok((EMAIL_ONLY_KINDS as readonly string[]).includes("continue"), "no WhatsApp template of its own");
  assert.ok(WHATSAPP_VIA_REMINDER.includes("continue"));
  const t = DEFAULT_TEMPLATES.email.continue;
  assert.match(t.subject, /^Continue your AI interview for \{\{jobTitle\}\} \| \{\{companyName\}\}$/);
  const body = renderTemplate(t.body, { candidateName: "Asha", jobTitle: "Dev", deadline: "Thu, 3 Dec 2026, 11:59 pm (IST)", interviewLink: "https://x/interview/t" });
  assert.match(body, /You started your AI interview for the position of Dev but have not finished it yet\. Your answers so far are saved/);
  assert.match(body, /Please finish before Thu, 3 Dec 2026, 11:59 pm \(IST\)\./);
  assert.match(body, /https:\/\/x\/interview\/t/);
  assert.equal(inactiveMinutesOf({}), 30);
  assert.equal(inactiveMinutesOf({ inactiveMinutes: 10 }), 30);
  assert.equal(inactiveMinutesOf({ inactiveMinutes: 45 }), 45);
  assert.equal(DEFAULT_SETTINGS.continueReminder, true);
  for (const k of ["selfExtendDays", "reminderHoursBeforeDeadline", "continueReminder", "inactiveMinutes"]) assert.ok((TEMPLATE_FIELDS as readonly string[]).includes(k), k);
});

test("digest: due by the company zone's hour", () => {
  const now = new Date("2026-11-30T08:30:00Z"); // 14:00 IST, 08:30 London, 03:30 New York
  assert.equal(digestDue({ enabled: true, hour: 9, now }), true);
  assert.equal(digestDue({ enabled: true, hour: 9, now, timeZone: "Europe/London" }), false);
  assert.equal(digestDue({ enabled: true, hour: 8, now, timeZone: "Europe/London" }), true);
  assert.equal(istDate(new Date("2026-11-30T20:00:00Z")), "2026-12-01");
  assert.equal(istDate(new Date("2026-11-30T20:00:00Z"), "Europe/London"), "2026-11-30");
  assert.equal(zoneDay(new Date("2026-11-30T20:00:00Z"), "UTC"), "2026-11-30");
  assert.equal(zoneHour(new Date("2026-11-30T20:00:00Z"), "UTC"), 20);
  const text = digestText(
    { completed: [], awaitingCount: 0, awaiting: [], noShows: [], expiring: [{ name: "M", position: "S", status: "scheduled", closesAt: new Date("2026-11-30T12:00:00Z") }] },
    { company: "U", panelUrl: "https://x", timeZone: "Europe/London" }
  );
  assert.match(text, /until 30 Nov, 12:00 pm \((GMT|UTC)\)/);
});
