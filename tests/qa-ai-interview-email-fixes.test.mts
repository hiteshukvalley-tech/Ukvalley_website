// QA fixes: AI interview deadlines (N4), "1 try" (N8), where a candidate stopped (#27), the interview
// link address in production (#33) and the Round 2 setup checklist (#37). Pure parts only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { endOfDayAfter, formatInZone } from "../src/lib/ai-interview/types.ts";
import { countOf, plural } from "../src/lib/plural.ts";
import { stuckAtText } from "../src/lib/ai-interview/hr-view.ts";
import { pickInterviewBase } from "../src/lib/ai-interview/interview-base.ts";
import { DEFAULT_SETTINGS as ROUND2_DEFAULTS, round2Setup } from "../src/lib/round2/shared.ts";

test("deadline: invited 19 Nov 11:05 am IST, 3 days → Sun 22 Nov 11:59 pm IST (not 24 hours later)", () => {
  const invited = new Date("2026-11-19T05:35:00Z"); // 11:05 am IST
  const end = endOfDayAfter(invited, 3, "Asia/Kolkata");
  assert.equal(end.toISOString(), "2026-11-22T18:29:00.000Z");
  assert.match(formatInZone(end, "Asia/Kolkata"), /22 Nov.*11:59/);
  assert.notEqual(end.getTime(), invited.getTime() + 24 * 3600_000);
});

test("deadline: 1 day → 11:59 pm IST the next day; late-evening invite still gets the whole last day", () => {
  assert.equal(endOfDayAfter(new Date("2026-11-19T05:35:00Z"), 1, "Asia/Kolkata").toISOString(), "2026-11-20T18:29:00.000Z");
  // 11:50 pm IST on 19 Nov (18:20 UTC): the day is the 19th in India, so 1 day → 20 Nov 11:59 pm IST.
  assert.equal(endOfDayAfter(new Date("2026-11-19T18:20:00Z"), 1, "Asia/Kolkata").toISOString(), "2026-11-20T18:29:00.000Z");
  // 00:10 am IST on 20 Nov (18:40 UTC on the 19th): the 20th in India → 21 Nov.
  assert.equal(endOfDayAfter(new Date("2026-11-19T18:40:00Z"), 1, "Asia/Kolkata").toISOString(), "2026-11-21T18:29:00.000Z");
});

test("plural: 1 try, 2 tries, 0 emails, irregular and -es words", () => {
  assert.equal(countOf(1, "try"), "1 try");
  assert.equal(countOf(2, "try"), "2 tries");
  assert.equal(countOf(0, "try"), "0 tries");
  assert.equal(countOf(0, "email"), "0 emails");
  assert.equal(countOf(1, "interview"), "1 interview");
  assert.equal(plural("reply", 3), "replies");
  assert.equal(plural("day", 2), "days");
  assert.equal(plural("box", 2), "boxes");
  assert.equal(plural("person", 4), "people");
  assert.equal(plural("child", 2, "children"), "children");
});

test("where the candidate stopped: plain words for HR", () => {
  const at = new Date("2026-11-19T06:00:00Z");
  assert.equal(stuckAtText({}), "");
  assert.equal(stuckAtText({ linkOpenedAt: at, startedAt: at }), "");
  assert.equal(stuckAtText({ linkOpenedAt: at }), "Opened the link, did not accept the consent.");
  assert.match(stuckAtText({ linkOpenedAt: at, consent: { at } }), /before the camera and microphone check finished/);
  assert.match(
    stuckAtText({ linkOpenedAt: at, consent: { at }, deviceCheck: { at, camera: false, microphone: false, error: "NotAllowedError: blocked" } }),
    /check: it failed \(NotAllowedError: blocked\)/
  );
  assert.equal(
    stuckAtText({ linkOpenedAt: at, consent: { at }, portalStep: { step: "device", at, note: "Microphone allowed but no voice heard after 12 seconds" } }),
    "Stopped at: Camera and microphone check (Microphone allowed but no voice heard after 12 seconds)."
  );
  assert.equal(stuckAtText({ linkOpenedAt: at, portalStep: { step: "ready", at } }), "Stopped at: Ready to start (rules).");
});

test("interview link address: localhost never used on a production server", () => {
  const site = { siteUrl: "https://ukvalley.com", apiUrl: "https://ukvalley.com" };
  assert.equal(pickInterviewBase({ ...site, override: "http://localhost:3000", nodeEnv: "production" }).base, "https://ukvalley.com");
  assert.ok(pickInterviewBase({ ...site, override: "http://localhost:3000", nodeEnv: "production" }).ignored);
  assert.equal(pickInterviewBase({ ...site, override: "http://localhost:3000", nodeEnv: "development" }).base, "http://localhost:3000");
  assert.equal(pickInterviewBase({ ...site, override: "", nodeEnv: "production" }).base, "https://ukvalley.com");
});

test("Round 2 setup checklist: booking off and no interviewers are listed", () => {
  const items = round2Setup(ROUND2_DEFAULTS);
  assert.deepEqual(items.filter((x) => !x.done).map((x) => x.key), ["interviewers", ...(items.find((x) => x.key === "hours")?.done ? [] : ["hours"]), "enabled"]);
  const ready = round2Setup({
    ...ROUND2_DEFAULTS,
    enabled: true,
    meeting: "google",
    week: { ...ROUND2_DEFAULTS.week, mon: [{ from: "10:00", to: "17:00" }] },
    interviewers: [{ id: "a", name: "A", email: "a@example.com", phone: "", meetLink: "", active: true, jobs: [], days: [], daysOff: [], dates: [] }],
  });
  assert.ok(ready.every((x) => x.done));
  const ownLinks = round2Setup({ ...ROUND2_DEFAULTS, enabled: true, meeting: "interviewer", week: { ...ROUND2_DEFAULTS.week, mon: [{ from: "10:00", to: "17:00" }] }, interviewers: [{ id: "a", name: "A", email: "a@example.com", phone: "", meetLink: "", active: true, jobs: [], days: [], daysOff: [], dates: [] }] });
  assert.equal(ownLinks.find((x) => x.key === "meeting")?.done, false);
});
