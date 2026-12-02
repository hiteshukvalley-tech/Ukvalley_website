// "I need more time" (GrowthValley's extendSelf): who may extend, by how much, and why not. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { SELF_EXTEND_DEFAULT_DAYS, closedText, selfExtendDaysOf, selfExtendInfo, selfExtendRefusal, sentWithDeadline } from "../src/lib/ai-interview/rules.ts";
import { DEFAULT_SETTINGS, endOfDayAfter } from "../src/lib/ai-interview/types.ts";

const now = Date.parse("2026-11-30T06:00:00Z");
const startsAt = new Date(now - 3600_000);
const deadline = endOfDayAfter(startsAt, 3);
const base = { status: "scheduled", schedule: { startsAt, closesAt: deadline }, config: { selfExtendDays: 2 } } as Parameters<typeof selfExtendInfo>[0];

test("self-extend: the setting defaults to 2 days and stays within 0–14", () => {
  assert.equal(DEFAULT_SETTINGS.selfExtendDays, 2);
  assert.equal(selfExtendDaysOf({}), SELF_EXTEND_DEFAULT_DAYS);
  assert.equal(selfExtendDaysOf({ selfExtendDays: 0 }), 0);
  assert.equal(selfExtendDaysOf({ selfExtendDays: 40 }), 14);
});

test("self-extend: any deadline type, also a booked slot (GrowthValley)", () => {
  assert.equal(sentWithDeadline({ closesAt: deadline }), true);
  // A booked slot: open joinWindowHours after a 10:00 start. Still extendable.
  const slot = { ...base, schedule: { startsAt, closesAt: new Date("2026-12-02T04:30:00Z") } };
  assert.equal(sentWithDeadline(slot.schedule), false);
  assert.equal(selfExtendInfo(slot, now).canExtend, true);
  assert.equal(selfExtendInfo({ ...base, schedule: null }, now).canExtend, false);
});

test("self-extend: allowed once, adds the days, before the deadline", () => {
  const ok = selfExtendInfo(base, now);
  assert.equal(ok.canExtend, true);
  assert.equal(ok.days, 2);
  assert.equal(Date.parse(ok.newDeadline!) - deadline.getTime(), 2 * 86400_000);
  assert.equal(sentWithDeadline({ closesAt: new Date(ok.newDeadline!) }), true);

  const used = { ...base, selfExtendedAt: new Date(now) };
  assert.equal(selfExtendInfo(used, now).canExtend, false);
  assert.match(selfExtendRefusal(used, now), /already used your one extension/);

  const off = { ...base, config: { selfExtendDays: 0 } };
  assert.equal(selfExtendInfo(off, now).canExtend, false);
  assert.match(selfExtendRefusal(off, now), /not available/);

  const late = selfExtendInfo(base, deadline.getTime() + 1000);
  assert.equal(late.canExtend, false);
  assert.match(selfExtendRefusal(base, deadline.getTime() + 1000), /already passed/);
});

test("self-extend: while open, also while running; not completed, cancelled or withdrawn (GrowthValley's texts)", () => {
  for (const status of ["scheduled", "in_progress", "interrupted", "accommodation"]) {
    assert.equal(selfExtendInfo({ ...base, status }, now).canExtend, true, status);
  }
  for (const status of ["completed", "cancelled", "missed", "expired"]) {
    assert.equal(selfExtendInfo({ ...base, status }, now).canExtend, false, status);
    assert.equal(selfExtendRefusal({ ...base, status }, now), closedText({ status }));
  }
  assert.match(selfExtendRefusal({ ...base, status: "completed" }, now), /already completed this interview/);
  assert.match(selfExtendRefusal({ ...base, status: "cancelled" }, now), /has been cancelled/);
  assert.match(selfExtendRefusal({ ...base, status: "expired" }, now), /time to take this interview has ended/);
  const withdrawn = { ...base, status: "cancelled", withdrawnAt: new Date(now) };
  assert.equal(selfExtendInfo(withdrawn, now).canExtend, false);
  assert.match(selfExtendRefusal(withdrawn, now), /withdrew your consent/);
});
