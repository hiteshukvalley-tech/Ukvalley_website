// Unit tests: HR's "Send again" / "Run again" copy tagged "sent again", the HR action limits kept in
// MongoDB (shared by every server, kept across restarts, fail open), and the file clean-up run
// 2 minutes after start-up besides every 6 hours (GrowthValley). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { notifyTryLink, retryTag, retryable } from "../src/lib/email-retry.ts";
import { hitSharedLimit, limitSlot, type LimitCollection, type LimitDoc } from "../src/lib/shared-limit-core.ts";
import {
  CLEANUP_BOOT_WINDOW_MS, CLEANUP_FIRST_MS, CLEANUP_MIN_GAP_MS, cleanupBootDue, cleanupBootJobId, cleanupRanRecently,
} from "../src/lib/file-cleanup-shared.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("sent again: HR's copy links to the line it repeats, automatic tries keep retryOf", () => {
  assert.deepEqual(notifyTryLink(1, "log1"), {});
  assert.deepEqual(notifyTryLink(1, "log2", "log1"), { resendOf: "log1" });
  assert.deepEqual(notifyTryLink(2, "log1"), { retryOf: "log1", attempt: "1" });
  assert.deepEqual(notifyTryLink(3, "log2", "log1"), { retryOf: "log2", attempt: "2" }, "a later try of the copy is an automatic retry");
  assert.equal(retryTag(notifyTryLink(1, "log2", "log1")), "sent again");
  assert.equal(retryTag(notifyTryLink(2, "log1")), "automatic retry");
  assert.equal(retryable({ kind: "ai_invite", to: "a@b.com", details: notifyTryLink(1, "log2", "log1") }), false, "no second retry chain");
});

test("sent again: wired into Send again and Run again", () => {
  const notify = src("src/lib/ai-interview/notify.ts");
  assert.match(notify, /resendOf\?: string/);
  assert.match(notify, /notifyTryLink\(attempt, job\.logId, resendOf\)/);
  assert.match(notify, /emailLogExists\(job\.logId\)/);
  assert.match(src("src/app/admin/(panel)/ai-interviews/[id]/extras-actions.ts"), /log\.channel === "email" \? \{ resendOf: log\.id \}/);
  const actions = src("src/app/admin/(panel)/ai-interviews/actions.ts");
  assert.equal((actions.match(/requeue\(job\._id, resendPayload\(job\)\)/g) ?? []).length, 2, "Send again and Run again");
  assert.match(src("src/lib/ai-interview/jobs.ts"), /resendOf: job\.payload\.logId/);
});

/** A fake collection with MongoDB's $inc / $setOnInsert upsert semantics. */
function fakeCol(fail = false) {
  const docs = new Map<string, LimitDoc>();
  const col: LimitCollection = {
    async findOneAndUpdate(filter, update) {
      if (fail) throw new Error("connection refused");
      const d = docs.get(filter._id) ?? { _id: filter._id, count: 0, expiresAt: update.$setOnInsert.expiresAt };
      d.count += update.$inc.count;
      docs.set(d._id, d);
      return { ...d };
    },
  };
  return { col, docs };
}

test("shared limits: a window document per key, ending at the window's end (TTL)", () => {
  const w = 15 * 60_000;
  const s = limitSlot("hr-bulk", "HR@Example.com", w, 5 * w + 1000);
  assert.equal(s.id, "hr-bulk:hr@example.com:5");
  assert.equal(s.expiresAt.getTime(), 6 * w);
});

test("shared limits: counts across calls (and instances) and refuses over the limit", async () => {
  const { col, docs } = fakeCol();
  const w = 60_000;
  const t = 10 * w;
  for (let n = 0; n < 3; n++) assert.equal(await hitSharedLimit(col, "x", "a@b.com", w, 3, t + n), false);
  assert.equal(await hitSharedLimit(col, "x", "A@B.com", w, 3, t + 10), true, "the 4th in the window is refused");
  assert.equal(await hitSharedLimit(col, "x", "other@b.com", w, 3, t + 10), false, "per user");
  assert.equal(await hitSharedLimit(col, "x", "a@b.com", w, 3, t + w), false, "a new window starts over");
  assert.equal(docs.size, 3);
});

test("shared limits: a database error allows the action and is logged", async () => {
  const { col } = fakeCol(true);
  const logs: string[] = [];
  assert.equal(await hitSharedLimit(col, "hr-send", "a@b.com", 60_000, 1, Date.now(), (m) => logs.push(m)), false);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /connection refused/);
});

test("shared limits: HR limits and Send invitations again use the database store", () => {
  const hr = src("src/lib/ai-interview/hr-limits.ts");
  assert.match(hr, /sharedLimited\(`hr-\$\{kind\}`/);
  assert.match(hr, /windowMs: 60 \* 60_000, max: 200, message: "Too many invitations sent\. Please wait a while\."/);
  assert.match(hr, /windowMs: 15 \* 60_000, max: 30, message: "Too many bulk actions\. Please wait a few minutes\."/);
  assert.match(hr, /windowMs: 60 \* 60_000, max: 60, message: "Too many scoring requests\. Please wait a while\."/);
  assert.match(hr, /windowMs: 15 \* 60_000, max: 60, message: "Too many exports\. Please wait a few minutes\."/);
  const store = src("src/lib/shared-limit.ts");
  assert.match(store, /createIndex\(\{ expiresAt: 1 \}, \{ expireAfterSeconds: 0 \}\)/);
  const health = src("src/components/admin/email-health-actions.ts");
  assert.doesNotMatch(health, /new Map/);
  assert.match(health, /sharedLimited\("resend-invites", me\.id, WINDOW_MS, MAX_RUNS\)/);
});

test("file clean-up: 2 minutes after start-up, once for servers starting together", () => {
  const start = 1_000 * CLEANUP_BOOT_WINDOW_MS + 1000;
  assert.equal(cleanupBootJobId(start), cleanupBootJobId(start + 60_000), "same window, one job");
  assert.notEqual(cleanupBootJobId(start), cleanupBootJobId(start + CLEANUP_BOOT_WINDOW_MS));
  assert.ok(cleanupBootJobId(start).startsWith("file_cleanup:boot:"));
  assert.equal(cleanupBootDue(start, start), true);
  assert.equal(cleanupBootDue(start, start + CLEANUP_FIRST_MS), true);
  assert.equal(cleanupBootDue(start, start + CLEANUP_FIRST_MS + CLEANUP_BOOT_WINDOW_MS), false);
  const now = Date.now();
  assert.equal(cleanupRanRecently(null, now), false);
  assert.equal(cleanupRanRecently(new Date(now - 60_000).toISOString(), now), true);
  assert.equal(cleanupRanRecently(new Date(now - CLEANUP_MIN_GAP_MS).toISOString(), now), false);
  const jobs = src("src/lib/file-jobs.ts");
  assert.match(jobs, /if \(!fileJobsAllowed\(\)\) return;\n  const startedAt/, "never on a PC with the live database");
  assert.match(jobs, /cleanupBootDue\(startedAt, now\)\) await enqueue\(cleanupBootJobId\(startedAt\), "file_cleanup"/);
  const cleanup = src("src/lib/file-cleanup.ts");
  assert.match(cleanup, /if \(!s\.enabled \|\| !s\.rules\.some\(\(r\) => r\.enabled\)\) return;\n  if \(cleanupRanRecently\(s\.lastRun\?\.at\)\) return;/);
});
