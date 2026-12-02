// File storage, backups, the automatic file clean-up and the recording key ring (GrowthValley's
// FileStorageSettings / FileCheck / FileCleanupSettings / recording keys). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { LEGACY_KEY_ID, deriveRingKey, openBody, openSealed, parseSealed, sealWithKey } from "../src/lib/recording-seal.ts";
import { crc32, zipWriter } from "../src/lib/zip-stream.ts";
import {
  MAX_DAYS, MAX_RULES, appStillDue, doesRecordings, doesResumes, dueFilter, normalizeRules, recordingDueFilter, resumeDueFilter, ruleReason, ruleSummary,
} from "../src/lib/file-cleanup-shared.ts";
import {
  BACKUP_KINDS, FULL_ONLY_KINDS, STORES, STORE_ABOUT, backupRangeErrors, chunkStoreOf, csvCell, dayRange, diskAlert, filesElsewhere, fullBackupSummary, realDay, safeName, worstAlert,
  type CountsByStore,
} from "../src/lib/storage-shared.ts";
import { devServerOnSharedDatabase, notTheLiveDisk, usesRemoteDatabase } from "../src/lib/run-mode.ts";
import { FolderError, checkLocation, filePath } from "../src/lib/files-dir.ts";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- Recording key ring ----------

test("recording keys: a chunk names its key, so the key can change and old chunks still open", () => {
  const original = randomBytes(32);
  const k1 = deriveRingKey("first ring key, at least 32 characters long!!");
  const k2 = deriveRingKey("second ring key, at least 32 characters long!");
  const ring = new Map<string, Buffer>([[LEGACY_KEY_ID, original], ["aaaaaaaa", k1], ["bbbbbbbb", k2]]);
  const keyById = (id: string) => ring.get(id) ?? null;
  const plain = Buffer.from("a few seconds of webm video");

  const a = sealWithKey(plain, k1, "aaaaaaaa");
  const b = sealWithKey(plain, k2, "bbbbbbbb");
  assert.equal(parseSealed(a).kid, "aaaaaaaa");
  assert.equal(parseSealed(b).kid, "bbbbbbbb");
  assert.deepEqual(openSealed(a, keyById), plain);
  assert.deepEqual(openSealed(b, keyById), plain);

  // A chunk from before key rings: IV + tag + data with the original key, no header.
  const old = sealWithKey(plain, original, LEGACY_KEY_ID).subarray(4 + 1 + LEGACY_KEY_ID.length);
  assert.equal(parseSealed(old).kid, LEGACY_KEY_ID);
  assert.equal(parseSealed(old).tagged, false);
  assert.deepEqual(openSealed(old, keyById), plain);
  assert.deepEqual(openBody(Buffer.from(old), original), plain);

  // A removed key: GrowthValley's message.
  ring.delete("aaaaaaaa");
  assert.throws(() => openSealed(a, keyById), /encryption key "aaaaaaaa" of this recording was removed/);
  // Tampered bytes never open.
  const bad = Buffer.from(b);
  bad[bad.length - 1] ^= 1;
  assert.throws(() => openSealed(bad, keyById));
});

test("recording keys: crypto.ts and recordings.ts use the ring for every recording chunk", () => {
  const crypto = src("src/lib/ai-interview/crypto.ts");
  assert.match(crypto, /sealRecording/);
  assert.match(crypto, /openSealed\(stored, recordingKeyById\)/);
  const rec = src("src/lib/ai-interview/recordings.ts");
  assert.match(rec, /ensureRecordingKeys\(\)/);
  assert.match(rec, /kid,/);
  const ring = src("src/lib/recording-keys.ts");
  assert.match(ring, /Use at least 32 characters, or leave it empty to create a strong key automatically\./);
  assert.match(ring, /This key is still needed to play \$\{inUse\} recording\(s\)/);
});

// ---------- Zip ----------

test("zip: CRC-32 and a readable stored zip, written as a stream", async () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(crc32(Buffer.from("6789"), crc32(Buffer.from("12345"))), 0xcbf43926);
  const out = new PassThrough();
  const parts: Buffer[] = [];
  out.on("data", (c) => parts.push(c));
  const zip = zipWriter(out);
  await zip.add("résumés/a.txt", () => [Buffer.from("hello "), Buffer.from("world")], { date: new Date("2026-11-30T10:00:00Z") });
  await zip.add("data/README.txt", async function* () {
    yield Buffer.from("readme");
  });
  await zip.finish();
  out.end();
  await new Promise((r) => out.on("end", r));
  const buf = Buffer.concat(parts);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  assert.equal(buf.readUInt16LE(end + 10), 2);
  const cdStart = buf.readUInt32LE(end + 16);
  assert.equal(buf.readUInt32LE(cdStart), 0x02014b50);
  assert.equal(buf.readUInt32LE(cdStart + 16), crc32(Buffer.from("hello world")));
  const nameLen = buf.readUInt16LE(26);
  assert.equal(buf.subarray(30, 30 + nameLen).toString("utf8"), "résumés/a.txt");
  assert.equal(buf.subarray(30 + nameLen, 30 + nameLen + 11).toString(), "hello world");
  assert.equal(zip.count(), 2);
});

test("zip: a file that fails half-way is marked partial (the download is stopped)", async () => {
  const out = new PassThrough();
  out.resume();
  const zip = zipWriter(out);
  let n = 0;
  await assert.rejects(
    zip.add("x.webm", async function* () {
      n += 1;
      yield Buffer.from("piece 1");
      if (n > 1) throw new Error("piece 2 missing");
    }),
    (e: Error & { partial?: boolean }) => e.partial === true
  );
});

// ---------- Automatic file clean-up ----------

test("clean-up: rules are checked like GrowthValley's (what, statuses, 1–3650 days, at most 20)", () => {
  let n = 0;
  const id = () => `0000000${++n}`;
  const ok = normalizeRules([{ what: "both", statuses: ["rejected", "on-hold", "rejected"], days: 7 }], id);
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.rules[0].enabled, true);
  assert.deepEqual(ok.rules[0].statuses, ["on-hold", "rejected"]); // pipeline order, no duplicates
  assert.match(ok.rules[0].id, /^[0-9a-f]{8}$/);
  const bad = normalizeRules([{ what: "all", statuses: [], days: 0 }, { what: "resumes", statuses: ["nope"], days: 3651 }], id);
  assert.equal(bad.errors["rules.0.what"], "Choose resumes, recordings or both");
  assert.equal(bad.errors["rules.0.statuses"], "Choose at least one status");
  assert.equal(bad.errors["rules.0.days"], `Days must be a whole number from 1 to ${MAX_DAYS}`);
  assert.equal(bad.errors["rules.1.statuses"], "Unknown status: nope");
  assert.ok(bad.errors["rules.1.days"]);
  assert.equal(bad.rules.length, 0);
  assert.equal(normalizeRules(Array.from({ length: MAX_RULES + 1 }, () => ({ what: "both", statuses: ["rejected"], days: 7 }))).errors.rules, "At most 20 rules");
  assert.equal(normalizeRules("x").errors.rules, "Rules must be a list");
  // Two rules with the same id get different ids.
  const twice = normalizeRules([{ id: "abcdef12", what: "both", statuses: ["rejected"], days: 7 }, { id: "abcdef12", what: "both", statuses: ["rejected"], days: 9 }], id);
  assert.notEqual(twice.rules[0].id, twice.rules[1].id);
});

test("clean-up: texts, due filters and what each rule deletes", () => {
  const rule = { id: "abcdef12", enabled: true, what: "both" as const, statuses: ["rejected" as const, "on-hold" as const], days: 7 };
  assert.equal(ruleReason(rule), "Automatic clean-up: Rejected, On Hold for 7 days");
  assert.equal(ruleReason({ statuses: ["rejected"], days: 1 }), "Automatic clean-up: Rejected for 1 day");
  assert.equal(ruleSummary(rule), "Delete the resume and AI interview recordings 7 days after the status becomes On Hold or Rejected.");
  assert.equal(ruleSummary({ ...rule, statuses: [] }), null);
  assert.equal(ruleSummary({ ...rule, days: "" }), null);
  assert.ok(doesResumes(rule) && doesRecordings(rule));
  assert.ok(!doesRecordings({ what: "resumes" }) && !doesResumes({ what: "recordings" }));

  const now = new Date("2026-11-30T12:00:00Z");
  const f = dueFilter(rule, now);
  assert.deepEqual(f.status, { $in: ["rejected", "on-hold"] });
  assert.equal((f.$or[0].statusChangedAt as { $lte: Date }).$lte.toISOString(), "2026-11-23T12:00:00.000Z");
  assert.deepEqual(resumeDueFilter(rule, now)["resume.fileId"], { $nin: [null, ""] });
  const r = recordingDueFilter(rule, ["a1"], now);
  assert.deepEqual(r.status, { $in: ["completed", "missed", "expired", "cancelled"] });
  assert.deepEqual(r["recording.deletedAt"], { $exists: false });

  assert.ok(appStillDue({ status: "rejected", statusChangedAt: new Date("2026-11-20T00:00:00Z") }, rule, now));
  assert.ok(!appStillDue({ status: "rejected", statusChangedAt: new Date("2026-11-29T00:00:00Z") }, rule, now));
  assert.ok(!appStillDue({ status: "selected", statusChangedAt: new Date("2026-01-01T00:00:00Z") }, rule, now));
  assert.ok(appStillDue({ status: "on-hold", updatedAt: new Date("2026-11-01T00:00:00Z") }, rule, now));
});

test("clean-up: OFF by default, only files are deleted, and GrowthValley's texts are shown", () => {
  const server = src("src/lib/file-cleanup.ts");
  assert.match(server, /enabled: doc\?\.enabled === true/);
  assert.match(server, /fileId: "", name: old\.name/); // the application keeps the name, size, date and reason
  assert.match(server, /deleteInterviewRecording\(iv\._id, "System", reason\)/);
  const form = src("src/app/admin/(panel)/account/cleanup-form.tsx");
  assert.match(form, /Nothing is deleted automatically\. Add rules below, then switch it on and save\./);
  assert.match(form, /Delete these files automatically\?/);
  const panel = src("src/app/admin/(panel)/applications/[id]/resume-panel.tsx");
  assert.match(panel, /was deleted automatically on/);
  assert.match(src("src/app/admin/(panel)/ai-interviews/[id]/page.tsx"), /recording\.deleteReason/);
  // The HR panel opens /admin/account, so the clean-up is there.
  assert.match(src("src/app/admin/(panel)/account/page.tsx"), /<CleanupSection show=\{canCleanup\} \/>/);
});

// ---------- Storage choices, moves and backups ----------

const counts = (): CountsByStore => {
  const z = () => Object.fromEntries(STORES.map((s) => [s, { count: 0, bytes: 0 }])) as CountsByStore["resumes"];
  return { resumes: z(), recordings: z() };
};

test("storage: four places, the disk note, files elsewhere and the worst note", () => {
  assert.deepEqual([...STORES], ["database", "disk", "s3", "r2"]);
  assert.match(STORE_ABOUT.disk, /Render/);
  assert.equal(chunkStoreOf("gridfs"), "database");
  assert.equal(chunkStoreOf(undefined), "database");
  assert.equal(chunkStoreOf("r2"), "r2");
  const c = counts();
  c.resumes.database.count = 3;
  c.resumes.r2.count = 2;
  assert.equal(filesElsewhere(c, "resumes", "r2"), 3);
  assert.equal(filesElsewhere(c, "resumes", "disk"), 5);
  assert.equal(worstAlert([]), null);
  assert.equal(worstAlert([{ store: "backup", level: "warning", message: "a" }, { store: "files", level: "critical", message: "b" }])!.store, "files");
  assert.equal(diskAlert({ total: 100, free: 50 }, 80, true), null);
  assert.equal(diskAlert({ total: 100, free: 5 }, 80, false), null);
  assert.equal(diskAlert({ total: 100, free: 5 }, 80, true)!.level, "critical");
});

test("backups: kinds, dates, names and CSV cells", () => {
  assert.deepEqual([...BACKUP_KINDS], ["resumes", "recordings", "data", "all"]);
  assert.deepEqual([...FULL_ONLY_KINDS], ["data", "all"]);
  assert.ok(realDay("2026-02-28"));
  assert.ok(!realDay("2026-02-31"));
  assert.deepEqual(backupRangeErrors("2026-11-10", "2026-11-01"), { to: "The end date must be on or after the start date." });
  assert.deepEqual(backupRangeErrors("2026-13-01", ""), { from: "Choose a valid start date." });
  assert.deepEqual(backupRangeErrors("", ""), {});
  assert.equal(dayRange({ from: "2026-11-01" }).createdAt!.$gte!.toISOString(), "2026-10-31T18:30:00.000Z");
  assert.deepEqual(dayRange({}), {});
  assert.equal(safeName('a/b:c*?"<>|d'), "a b c d");
  assert.equal(safeName(""), "file");
  assert.equal(csvCell("=SUM(A1)"), `"'=SUM(A1)"`);
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(fullBackupSummary({ resumes: 1, recordings: 2, records: 2345, tables: 9, bytes: 0 }), "1 resume, 2 recording parts and 2,345 database records (9 tables), about 0 MB.");
  const ui = src("src/app/admin/(panel)/account/storage-check.tsx");
  assert.match(ui, /Database records \(all data\)/);
  assert.match(ui, /Download full backup/);
  const backup = src("src/lib/file-backup.ts");
  assert.match(backup, /adminUsers: \["passwordHash"\]/);
});

test("run mode: a developer's PC on the shared database never writes files to its own disk", () => {
  assert.equal(usesRemoteDatabase("mongodb+srv://u:p@cluster0.abc.mongodb.net/db"), true);
  assert.equal(usesRemoteDatabase("mongodb://localhost:27017/db"), false);
  assert.equal(usesRemoteDatabase(""), false);
  assert.equal(devServerOnSharedDatabase({ NODE_ENV: "development", MONGODB_URI: "mongodb+srv://x.mongodb.net/db" }), true);
  assert.equal(devServerOnSharedDatabase({ NODE_ENV: "production", MONGODB_URI: "mongodb+srv://x.mongodb.net/db" }), false);
  assert.equal(notTheLiveDisk({ NODE_ENV: "development", MONGODB_URI: "mongodb+srv://x.mongodb.net/db", FILES_ON_THIS_COMPUTER: "allow" }), false);
});

test("server disk: folder rules and safe file paths", () => {
  const home = path.join(os.tmpdir(), "home-test");
  const app = path.join(home, "apps", "ukvalley");
  const tmp = path.join(path.parse(os.tmpdir()).root, "tmp-x");
  assert.throws(() => checkLocation(path.join(app, "files"), app, tmp, home), FolderError);
  assert.throws(() => checkLocation(path.join(home, "apps", "files"), app, tmp, home), /next to the app/);
  assert.throws(() => checkLocation(path.join(home, "public_html", "files"), app, tmp, home), /public/);
  assert.throws(() => checkLocation(path.join(tmp, "files"), app, tmp, home), /temporary/);
  assert.doesNotThrow(() => checkLocation(path.join(home, "ukvalley-files"), app, tmp, home));
  const dir = path.join(home, "ukvalley-files");
  assert.equal(filePath("resumes", "abc", dir), path.join(dir, "resumes", "abc"));
  assert.throws(() => filePath("resumes", "../../etc/passwd", dir), /Invalid file name/);
});
