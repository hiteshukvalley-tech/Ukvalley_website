// Unit tests for Settings → Connected services: several named key sets per service
// (src/lib/integration-keys-sets-shared.ts, GrowthValley's IntegrationSettings). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyDef } from "../src/lib/integration-keys-shared.ts";
import {
  LEGACY_SET_ID, SET_GROUPS, SET_KEY_NAMES, afterRemoveSetText, groupStateOf, groupStatusText, sameTarget, setLabelError,
  setReady, setValuesFromForm,
} from "../src/lib/integration-keys-sets-shared.ts";

test("sets: every field is a known key, kept in one service only", () => {
  const seen = new Set<string>();
  for (const g of SET_GROUPS) {
    for (const n of [...g.fields, ...g.required, ...g.bound]) assert.ok(keyDef(n), n);
    for (const n of g.fields) {
      assert.ok(!seen.has(n), `${n} in two services`);
      seen.add(n);
    }
  }
  assert.equal(SET_KEY_NAMES.length, seen.size);
  // Claude keys have their own section, the recording key and the interview link stay single values.
  for (const n of ["ANTHROPIC_API_KEY", "RECORDING_ENCRYPTION_KEY", "INTERVIEW_BASE_URL"]) assert.ok(!SET_KEY_NAMES.includes(n), n);
});

test("sets: keys saved one by one before sets become the set “Main”, in use", () => {
  const at = new Date("2026-01-01");
  const state = groupStateOf({ values: { DEEPGRAM_API_KEY: { enc: "x", last4: "abcd", updatedAt: at, updatedBy: "hr@x.com" }, WHATSAPP_TOKEN: { enc: "y", last4: "1234", updatedAt: at, updatedBy: "a" } } }, "speech");
  assert.equal(state.active, LEGACY_SET_ID);
  assert.equal(state.sets.length, 1);
  assert.equal(state.sets[0].label, "Main");
  assert.deepEqual(Object.keys(state.sets[0].values), ["DEEPGRAM_API_KEY"]);
  assert.equal(state.sets[0].createdBy, "hr@x.com");
  // Nothing saved: no sets. Stored sets win over old single values.
  assert.deepEqual(groupStateOf(null, "google"), { active: null, sets: [] });
  const stored = groupStateOf({ values: { DEEPGRAM_API_KEY: { enc: "x", last4: "abcd", updatedAt: at, updatedBy: "a" } }, sets: { speech: { active: null, sets: [] } } }, "speech");
  assert.deepEqual(stored, { active: null, sets: [] });
});

test("sets: the form is checked, required fields and S3 needs a bucket", () => {
  let r = setValuesFromForm("speech", { DEEPGRAM_API_KEY: "", DEEPGRAM_MODEL: "nova-3", DEEPGRAM_LANGUAGE: "auto" });
  assert.equal(r.errors.DEEPGRAM_API_KEY, "Enter the Deepgram API key.");
  r = setValuesFromForm("recordings", { RECORDING_STORAGE: "s3", S3_RECORDINGS_BUCKET: "" });
  assert.ok(r.errors.S3_RECORDINGS_BUCKET);
  r = setValuesFromForm("recordings", { RECORDING_STORAGE: "gridfs" });
  assert.deepEqual(r.errors, {});
  r = setValuesFromForm("whatsapp", { WHATSAPP_TOKEN: "a b", WHATSAPP_PHONE_NUMBER_ID: "12x" });
  assert.ok(r.errors.WHATSAPP_TOKEN && r.errors.WHATSAPP_PHONE_NUMBER_ID);
  r = setValuesFromForm("google", { GOOGLE_CLIENT_ID: 5 as unknown as string });
  assert.equal(r.errors.GOOGLE_CLIENT_ID, "OAuth client ID: enter text.");
});

test("sets: an empty secret box keeps the saved secret only while the account stays the same", () => {
  const saved = { GOOGLE_CLIENT_ID: "1-a.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "GOCSPX-secret-123" };
  let r = setValuesFromForm("google", { GOOGLE_CLIENT_ID: "1-a.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "" }, saved);
  assert.deepEqual(r.errors, {});
  assert.equal(r.values.GOOGLE_CLIENT_SECRET, saved.GOOGLE_CLIENT_SECRET);
  r = setValuesFromForm("google", { GOOGLE_CLIENT_ID: "2-b.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "" }, saved);
  assert.match(r.errors.GOOGLE_CLIENT_SECRET, /again/);
  assert.equal(sameTarget("recordings", { AWS_ACCESS_KEY_ID: "AKIA1", S3_RECORDINGS_BUCKET: "b" }, { AWS_ACCESS_KEY_ID: "akia1", S3_RECORDINGS_BUCKET: "b" }), true);
  assert.equal(setReady("google", r.values), false);
});

test("sets: names, status badge and the remove message, as on GrowthValley", () => {
  assert.equal(setLabelError(" "), "Give it a name, e.g. Main or Backup.");
  assert.ok(setLabelError("x".repeat(61)));
  assert.equal(setLabelError("Backup"), "");
  const sets = [
    { id: "a", label: "Main", active: true, createdAt: "2026-01-01T00:00:00Z" },
    { id: "b", label: "Backup", active: false, createdAt: "2026-02-01T00:00:00Z" },
  ];
  assert.equal(groupStatusText({ ready: true, sets } as never), "On · using “Main”");
  assert.equal(groupStatusText({ ready: true, sets: [] }), "On · from the server settings (.env)");
  assert.equal(groupStatusText({ ready: false, sets: [] }), "Not set up");
  assert.equal(afterRemoveSetText({ sets, envReady: false } as never, "a"), " “Backup” will be used instead.");
  assert.equal(afterRemoveSetText({ sets, envReady: false } as never, "b"), "");
  assert.match(afterRemoveSetText({ sets: [sets[0]], envReady: true } as never, "a"), /\.env will be used again/);
  assert.match(afterRemoveSetText({ sets: [sets[0]], envReady: false } as never, "a"), /stops being used/);
});
