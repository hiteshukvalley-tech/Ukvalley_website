import test from "node:test";
import assert from "node:assert/strict";
import { sortCompareRows } from "../src/lib/ai-interview/compare-sort.ts";
import { HISTOGRAM_BUCKETS, bucketOf, feedOf, type FeedRow } from "../src/lib/ai-interview/dashboard-feed-view.ts";
import { readScheduleFilters, scheduleParams, SCHEDULE_SORTS } from "../src/lib/ai-interview/schedule-query.ts";
import { STATUS_TABS, statusTabLabel, statusTabOf } from "../src/lib/ai-interview/types.ts";

// GrowthValley parity of the HR screens: Compare AI scores, the AI dashboard and the list.

const row = (rank: number, name: string, completedAt: string | null, technical: number | null) => ({ rank, name, completedAt, scores: { technical } });

test("compare: sort by score (rank), name, latest completed or one area; missing values last, ties by rank", () => {
  const rows = [row(1, "zoe", "2026-11-01T10:00:00Z", 6), row(2, "Amit", null, null), row(3, "bela", "2026-11-03T10:00:00Z", 9), row(4, "amit", "2026-11-02T10:00:00Z", 6)];
  assert.deepEqual(sortCompareRows(rows, "score").map((r) => r.rank), [1, 2, 3, 4]);
  assert.deepEqual(sortCompareRows(rows, "name").map((r) => r.rank), [2, 4, 3, 1]);
  assert.deepEqual(sortCompareRows(rows, "date").map((r) => r.rank), [3, 4, 1, 2]);
  assert.deepEqual(sortCompareRows(rows, "technical").map((r) => r.rank), [3, 1, 4, 2]);
  assert.deepEqual(sortCompareRows(rows, "unknown").map((r) => r.rank), [1, 2, 3, 4]);
});

test("dashboard: ten 10-point score buckets, one per applicant (latest attempt), cancelled-before-start left out", () => {
  assert.equal(HISTOGRAM_BUCKETS.length, 10);
  assert.deepEqual([0, 9, 10, 59, 99, 100].map(bucketOf), [0, 0, 1, 5, 9, 9]);
  const at = (d: number) => new Date(Date.UTC(2026, 10, d));
  const done = (overall: number) => ({ state: "done", result: { overall } });
  const rows: FeedRow[] = [
    { _id: "a1", applicationId: "A", attempt: 1, position: "Dev", status: "completed", candidate: { name: "Asha" }, createdAt: at(1), startedAt: at(1), completedAt: at(2), evaluation: done(40) },
    { _id: "a2", applicationId: "A", attempt: 2, position: "Dev", status: "completed", candidate: { name: "Asha" }, createdAt: at(3), startedAt: at(3), completedAt: at(4), evaluation: done(85), hr: { current: { decision: "next_round", by: "hr@x", at: at(5) } } as never },
    { _id: "b1", applicationId: "B", position: "Dev", status: "cancelled", candidate: { name: "Bela" }, createdAt: at(6), evaluation: done(10) },
    { _id: "c1", applicationId: "C", position: "Dev", status: "completed", candidate: { name: "Chen" }, createdAt: at(1), completedAt: at(7), evaluation: { state: "pending" } },
  ];
  const f = feedOf(rows);
  assert.equal(f.scored, 1);
  assert.equal(f.histogram[8].count, 1);
  assert.equal(f.histogram.reduce((n, b) => n + b.count, 0), 1);
  // Newest first: Chen completed (not scored yet), Bela invited, Asha's decision, …
  assert.deepEqual(f.activity.slice(0, 3).map((e) => [e.type, e.candidateName]), [["completed", "Chen"], ["invited", "Bela"], ["decided", "Asha"]]);
  const chen = f.activity[0];
  assert.equal(chen.type === "completed" && chen.score, null);
  assert.ok(f.activity.length <= 10);
});

test("list: newest first by default, GrowthValley's sort names, old 'schedule' links still read", () => {
  assert.equal(readScheduleFilters(() => undefined).sort, "created");
  assert.equal(scheduleParams(readScheduleFilters(() => undefined)).toString(), "");
  assert.equal(readScheduleFilters((k) => (k === "sort" ? "schedule" : undefined)).sort, "schedule");
  assert.deepEqual(Object.values(SCHEDULE_SORTS), ["Newest first", "Highest AI score first", "Deadline (soonest first)"]);
});

test("list: GrowthValley's status tabs, each covering our statuses; ?status= reads a tab first", () => {
  assert.deepEqual(STATUS_TABS.map((t) => statusTabLabel[t]), ["Invited", "In progress", "Completed", "Expired", "Cancelled", "Consent withdrawn", "Replaced by retake"]);
  assert.equal(statusTabOf({ status: "scheduled" }), "invited");
  assert.equal(statusTabOf({ status: "accommodation" }), "invited");
  assert.equal(statusTabOf({ status: "interrupted" }), "in_progress");
  assert.equal(statusTabOf({ status: "missed" }), "expired");
  assert.equal(statusTabOf({ status: "cancelled" }), "cancelled");
  assert.equal(statusTabOf({ status: "cancelled", withdrawnAt: new Date() }), "withdrawn");
  assert.equal(statusTabOf({ status: "cancelled", retakenBy: "x" }), "retaken");
  const expired = readScheduleFilters((k) => (k === "status" ? "expired" : undefined));
  assert.equal(expired.tab, "expired");
  assert.equal(expired.status, "");
  assert.equal(scheduleParams(expired).toString(), "status=expired");
  const old = readScheduleFilters((k) => (k === "status" ? "scheduled" : undefined));
  assert.deepEqual([old.tab, old.status], ["", "scheduled"]);
  assert.equal(scheduleParams(old).toString(), "status=scheduled");
});
