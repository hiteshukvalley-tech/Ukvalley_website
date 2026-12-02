// GrowthValley parity on the HR side of AI interviews: "Starts allowed", the shared test of a
// fixed question set, "Play from here" by the asked time, the written-interview refusal, the
// scoring retry note and the template limit. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INTERRUPTION_MS, STARTS_DEFAULT, STARTS_HINT, freshStarts, migrateStarts, openingUsesStart, outOfStarts, startsAllowedOf, startsRemaining, startsText, startsUsedOf,
} from "../src/lib/ai-interview/starts.ts";
import {
  ACCOMMODATION_CLOSED_TEXT, FIRST_PIECE_MS, LINK_CLOSED_TEXT, RETRY_NOTE, fixedSetText, partStarts, preparedText, retryNote, seekFor, writtenRefusal,
} from "../src/lib/ai-interview/hr-detail.ts";
import { reusableTest } from "../src/lib/ai-interview/fixed-test.ts";
import { DEFAULT_TEMPLATES, EMAIL_BODY_MAX, EMAIL_ONLY_KINDS } from "../src/lib/ai-interview/templates.ts";
import { DEFAULT_SETTINGS, effectiveSettings } from "../src/lib/ai-interview/types.ts";
import { TEMPLATE_FIELDS, mergeTemplateIntoOverride, templateSummary } from "../src/lib/ai-interview/interview-templates.ts";
import { readFileSync } from "node:fs";

const MIN = 60_000;

test("Starts allowed: GrowthValley's setting and the migration from Resumes after interruption", () => {
  assert.equal(DEFAULT_SETTINGS.maxStarts, 2);
  assert.equal(DEFAULT_SETTINGS.maxResumes, DEFAULT_SETTINGS.maxStarts - 1);
  assert.match(STARTS_HINT, /^Starts allowed, counting the first one\. Coming back after more than 15 minutes away uses a start; quick reloads are free\. A new deadline gives fresh starts\.$/);
  assert.equal(migrateStarts(undefined), STARTS_DEFAULT);
  assert.equal(migrateStarts({ maxResumes: 0 }), 1);
  assert.equal(migrateStarts({ maxResumes: 1 }), 2);
  assert.equal(migrateStarts({ maxResumes: 3 }), 3, "kept within 1–3");
  assert.equal(migrateStarts({ maxResumes: 10 }), 3);
  assert.equal(migrateStarts({ maxStarts: 1, maxResumes: 3 }), 1, "the new setting wins once saved");
  assert.equal(migrateStarts({ maxStarts: 9 }), 3);
});

test("Starts allowed on one interview: frozen settings keep what was promised", () => {
  assert.equal(startsAllowedOf({ maxStarts: 2, maxResumes: 1 }), 2);
  assert.equal(startsAllowedOf({ maxResumes: 3 }), 4, "an older interview is not cut down to 3");
  assert.equal(startsAllowedOf({}), STARTS_DEFAULT);
  const cfg = { maxStarts: 2, maxResumes: 1 };
  assert.equal(startsUsedOf({ resumes: 0, startedAt: null }), 0);
  assert.equal(startsUsedOf({ resumes: 1, startedAt: new Date() }), 2);
  assert.equal(startsRemaining({ resumes: 0, startedAt: null, config: cfg }), 2);
  assert.equal(startsRemaining({ resumes: 1, startedAt: new Date(), config: cfg }), 0);
  assert.equal(startsText({ resumes: 0, startedAt: new Date(), config: cfg }), "attempt 1 of 2");
});

test("Starts allowed: a break of more than 15 minutes uses a start, a quick reload is free", () => {
  const now = Date.parse("2026-11-30T10:00:00Z");
  const cfg = { maxStarts: 2 };
  const started = new Date(now - 60 * MIN);
  const base = { status: "in_progress", resumes: 0, startedAt: started, config: cfg };
  assert.equal(openingUsesStart({ ...base, lastActivityAt: new Date(now - 2 * MIN) }, now), false);
  assert.equal(openingUsesStart({ ...base, lastActivityAt: new Date(now - INTERRUPTION_MS - 1000) }, now), true);
  assert.equal(openingUsesStart({ status: "scheduled", startedAt: null }, now), true, "the first start");
  assert.equal(outOfStarts({ ...base, lastActivityAt: new Date(now - 20 * MIN) }, now), false, "a second start is left");
  assert.equal(outOfStarts({ ...base, resumes: 1, lastActivityAt: new Date(now - 20 * MIN) }, now), true);
  assert.equal(outOfStarts({ ...base, resumes: 1, lastActivityAt: new Date(now - 1 * MIN) }, now), false, "a reload never locks them out");
  assert.deepEqual(freshStarts(), { set: { resumes: 0 }, unset: { resumeAlertAt: "" } });
});

test("Allow written interview: refused once the link has closed, with GrowthValley's message", () => {
  const now = Date.parse("2026-11-30T10:00:00Z");
  const open = { closesAt: new Date(now + 3600_000) };
  const closed = { closesAt: new Date(now - 1000) };
  assert.equal(writtenRefusal({ status: "accommodation", schedule: open, accommodation: { requestedAt: new Date(now - MIN) } }, now), null);
  assert.equal(writtenRefusal({ status: "scheduled", schedule: open }, now), null);
  assert.equal(writtenRefusal({ status: "accommodation", schedule: closed, accommodation: { requestedAt: new Date(now - MIN) } }, now), ACCOMMODATION_CLOSED_TEXT);
  assert.equal(ACCOMMODATION_CLOSED_TEXT, "This interview is closed, so the request can no longer be answered. Create a new AI interview if needed.");
  assert.equal(writtenRefusal({ status: "expired", schedule: open }, now), LINK_CLOSED_TEXT);
  assert.equal(writtenRefusal({ status: "scheduled", schedule: null }, now), LINK_CLOSED_TEXT);
});

test("Play from here: the part and second for a question's asked time (GrowthValley's seekTo)", () => {
  const t0 = Date.parse("2026-11-30T10:00:00Z");
  const one = [{ segment: 0, startedAt: t0 }];
  assert.deepEqual(seekFor(new Date(t0 + 65_000), one), { segment: 0, seconds: 64, label: "01:04" });
  assert.deepEqual(seekFor(new Date(t0 - 30_000), one), { segment: 0, seconds: 0, label: "00:00" }, "asked just before the recording started");
  assert.equal(seekFor(new Date(t0 - 4 * MIN), one), null, "too long before the first part");
  assert.equal(seekFor(undefined, one), null);
  assert.equal(seekFor(new Date(t0), []), null);
  const two = [{ segment: 0, startedAt: t0 }, { segment: 1, startedAt: t0 + 10 * MIN }];
  assert.deepEqual(seekFor(new Date(t0 + 10 * MIN + 31_000), two), { segment: 1, seconds: 30, label: "part 2 00:30" });
  // Part starts: from an answer saved with its offset, else the first piece less one piece.
  const parts = partStarts(
    [{ segment: 0, from: new Date(t0 + FIRST_PIECE_MS) }, { segment: 1, from: new Date(t0 + 10 * MIN + 7000) }],
    [{ segment: 1, offsetMs: 60_000, endedAt: new Date(t0 + 11 * MIN) }]
  );
  assert.deepEqual(parts, [{ segment: 0, startedAt: t0 }, { segment: 1, startedAt: t0 + 10 * MIN }]);
});

test("Fixed question set: one shared test, reused only when complete", () => {
  const q = (n: number) => ({ id: `m${n}`, question: `Q${n}`, options: ["a", "b", "c", "d"], correctIndex: n % 4, topic: "t" });
  const list = [q(1), q(2), q(3)];
  const out = reusableTest(list, 3);
  assert.deepEqual(out, list);
  assert.notEqual(out![0].options, list[0].options, "a copy, not the other candidate's array");
  assert.equal(reusableTest(list, 5), null, "another test size");
  assert.equal(reusableTest([q(1), { ...q(2), options: ["a", "b"] }], 2), null);
  assert.equal(reusableTest(null, 3), null);
  assert.equal(reusableTest(list, 0), null);
  assert.deepEqual(fixedSetText({ fixedSet: "2026-11-01T00:00:00.000Z", mcqReused: true }), {
    main: "Fixed question set (the job's approved questions, word for word)",
    test: "Same multiple-choice test as other candidates of this job",
  });
  assert.equal(fixedSetText({}), null);
});

test("Scoring retry: GrowthValley's note only for a run the system started", () => {
  assert.equal(RETRY_NOTE, " It is tried again automatically in a few minutes.");
  assert.equal(retryNote({ state: "failed", trigger: "auto", retry: true }), RETRY_NOTE);
  assert.equal(retryNote({ state: "failed", retry: true }), RETRY_NOTE);
  assert.equal(retryNote({ state: "failed", trigger: "hr", retry: true }), "");
  assert.equal(retryNote({ state: "failed", trigger: "auto", retry: false }), "");
  assert.equal(retryNote({ state: "done", trigger: "auto", retry: true }), "");
});

test("Templates: GrowthValley's 3000-character limit, the built-in texts fit, deadline changes go out on WhatsApp", () => {
  assert.equal(EMAIL_BODY_MAX, 3000);
  for (const [kind, t] of Object.entries(DEFAULT_TEMPLATES.email)) assert.ok(t.body.length <= EMAIL_BODY_MAX, `${kind}: ${t.body.length}`);
  assert.ok(!(EMAIL_ONLY_KINDS as readonly string[]).includes("deadline_changed"));
  assert.equal(DEFAULT_TEMPLATES.whatsapp.deadline_changed.name, "ai_interview_update");
});

test("Prepared questions: GrowthValley's wording by whether the resume was read; older interviews neutral", () => {
  assert.equal(preparedText({ resumeUsed: true }), "Prepared by AI for this candidate (from the job and their resume); not asked yet.");
  assert.equal(preparedText({ resumeUsed: false }), "Prepared by AI for this candidate (from the job and the application); not asked yet.");
  assert.equal(preparedText({}), "Prepared by AI for this candidate; not asked yet.");
  assert.equal(preparedText(undefined), "Prepared by AI for this candidate; not asked yet.");
});

test("Starts allowed in interview templates: carried, summarised and applied to the job", () => {
  assert.ok((TEMPLATE_FIELDS as readonly string[]).includes("maxStarts"));
  assert.ok(templateSummary({ maxStarts: 3, maxResumes: 2 }).includes("3 starts allowed"));
  const override = mergeTemplateIntoOverride({ enabled: true, questionCount: 8 }, { maxStarts: 1, maxResumes: 0 });
  assert.deepEqual(override, { enabled: true, questionCount: 8, maxStarts: 1, maxResumes: 0 });
  const eff = effectiveSettings(DEFAULT_SETTINGS, override);
  assert.equal(eff.maxStarts, 1);
  assert.equal(eff.maxResumes, 0);
});

test("Interview page on phones: GrowthValley's order, the decision tools straight after the score", () => {
  const src = readFileSync(new URL("../src/app/admin/(panel)/ai-interviews/[id]/page.tsx", import.meta.url), "utf8");
  const order = (needle: string) => {
    const at = src.indexOf(needle);
    assert.ok(at >= 0, needle);
    const m = /order-(\d+) xl:order-none/.exec(src.slice(at, at + 400));
    assert.ok(m, `order class near ${needle}`);
    return Number(m[1]);
  };
  const evaluation = order('id="evaluation"');
  // AI score → Quick actions → HR review → Things to check, one after the other (GrowthValley).
  assert.equal(order('title="Quick actions"'), evaluation + 1);
  assert.equal(order('id="decision"'), order('title="Quick actions"') + 1, "HR review straight after Quick actions");
  assert.equal(order('id="things-to-check"'), order('id="decision"') + 1, "Things to check after HR review");
  assert.ok(order('id="things-to-check"') < order('id="transcript"'));
  assert.match(src, /contents xl:block xl:min-w-0 xl:space-y-6/, "two columns from xl");
});
