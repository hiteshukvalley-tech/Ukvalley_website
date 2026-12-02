import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { PassThrough } from "node:stream";
import { BSON } from "mongodb";
import { authSecret } from "@/lib/admin-auth";
import { getDb } from "@/lib/db/client";
import { applicationRef } from "@/lib/application-status-emails";
import { readChunk, type ChunkDoc } from "@/lib/ai-interview/recordings";
import { readResumeFile } from "@/lib/resume-files";
import { recordBackup } from "@/lib/file-safety";
import { devServerOnSharedDatabase } from "@/lib/run-mode";
import { ZIP_MAX_BYTES, ZIP_MAX_FILES, zipWriter, type PartialError } from "@/lib/zip-stream";
import {
  BACKUP_LINK_MINUTES, FULL_ONLY_KINDS, backupRangeErrors, csvText, dayRange, isBackupKind, safeName, type BackupKind, type BackupPlan, type StoreId,
} from "@/lib/storage-shared";

// Settings → File storage → "Download a backup" (GrowthValley's fileBackupService):
//   resumes / recordings  a .zip of the résumés (and an index.csv), or of the interview recordings,
//                         for a date range, downloaded through a short-lived signed link so the
//                         browser saves it directly (no size limit in the browser's memory).
//   data                  the database records: every collection as MongoDB Extended JSON, without
//                         password hashes and reset codes, with a README on how to restore them.
//   all                   everything in one zip: the records, the résumés and the recordings.
// data / all only for admins (full access). Nothing here changes or deletes a file.

export class BackupError extends Error {
  constructor(message: string, readonly errors?: Record<string, string>, readonly status = 400) {
    super(message);
  }
}

type Me = { id: string; role: string };
const isFull = (me: Me | null) => me?.role === "admin";

// Database records: every collection except the file stores (GridFS *.files / *.chunks: the résumés,
// recordings and media library themselves) and the fields that must never leave the server.
const isFileCollection = (name: string) => /\.(files|chunks)$/.test(name) || name.startsWith("system.");
const SECRET_FIELDS: Record<string, string[]> = {
  adminUsers: ["passwordHash"],
  adminOwner: ["passwordHash", "envFingerprint"],
  passwordResets: ["codeHash", "tokenHash"],
};
async function dataCollections(): Promise<string[]> {
  return (await getDb().listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((n) => !isFileCollection(n))
    .sort();
}

async function dataPlan() {
  const names = await dataCollections();
  const counts = await Promise.all(names.map((n) => getDb().collection(n).estimatedDocumentCount().catch(() => 0)));
  return { tables: names.length, records: counts.reduce((a, b) => a + b, 0) };
}

/** One collection as an Extended JSON array (ObjectIds and dates kept exactly), secrets removed. */
async function collectionJson(name: string): Promise<{ buf: Buffer; count: number }> {
  const drop = SECRET_FIELDS[name] ?? [];
  const projection = drop.length ? Object.fromEntries(drop.map((f) => [f, 0])) : undefined;
  const parts: Buffer[] = [];
  let n = 0;
  for await (const doc of getDb().collection(name).find({}, { projection })) {
    parts.push(Buffer.from(`${n ? ",\n" : "[\n"}${BSON.EJSON.stringify(doc, { relaxed: false })}`, "utf8"));
    n += 1;
  }
  parts.push(Buffer.from(n ? "\n]\n" : "[]\n", "utf8"));
  return { buf: Buffer.concat(parts), count: n };
}

const DATA_README = (at: string, rows: [string, number][]) =>
  [
    `Ukvalley database records, exported ${at} (UTC) from Settings → File storage → Download a backup.`,
    "One file per collection, MongoDB Extended JSON (ObjectIds and dates exactly as stored).",
    'Restore one collection: mongoimport --uri "<MONGODB_URI>" --collection <name> --jsonArray --file <name>.json',
    "Left out on purpose: password hashes and password-reset codes of the panel users (set passwords again",
    "with Forgot password? after a restore). Saved keys (Claude, SMTP, R2, S3, WhatsApp, recording keys) are",
    "included only in their encrypted form: they open again only with the same AUTH_SECRET.",
    "The resumes and recordings are not in this folder (see the resumes / recordings folders of a full backup);",
    "the media library images (GridFS) are not included either.",
    "PRIVATE: contains candidates’ personal data. Keep it off the server, in a safe place.",
    "",
    "Collection, records:",
    ...rows.map(([n, c]) => `  ${n}: ${c}`),
    "",
  ].join("\r\n");

type ResumeRow = { _id: string; name: string; position: string; createdAt: Date; status: string; resume: { fileId: string; name?: string; size?: number; storage?: StoreId; r2Set?: string } };
type PartRow = { _id: { iv: string; seg: number }; at: Date; bytes: number; mime: string; storages: string[] };

const resumeRows = (range: ReturnType<typeof dayRange>) =>
  getDb()
    .collection<ResumeRow>("applications")
    .find({ "resume.fileId": { $nin: [null, ""] }, ...range }, { projection: { name: 1, position: 1, createdAt: 1, status: 1, resume: 1 } })
    .sort({ createdAt: 1 })
    .toArray();

/** Recording parts (interview + segment), recorded in the range (the first chunk's time). */
const recordingRows = (range: ReturnType<typeof dayRange>) =>
  getDb()
    .collection("aiInterviewRecordings")
    .aggregate<PartRow>([
      ...(range.createdAt ? [{ $match: { at: range.createdAt } }] : []),
      { $group: { _id: { iv: "$interviewId", seg: "$segment" }, at: { $min: "$at" }, bytes: { $sum: "$size" }, mime: { $first: "$mime" }, storages: { $addToSet: "$storage" } } },
      { $sort: { at: 1 } },
    ])
    .toArray();

const resumeBytes = (rows: ResumeRow[]) => rows.reduce((n, a) => n + (a.resume?.size ?? 0), 0);
const recordingBytes = (rows: PartRow[]) => rows.reduce((n, r) => n + r.bytes, 0);
const tooBig = (bytes: number, files: number) => bytes > ZIP_MAX_BYTES * 0.95 || files > ZIP_MAX_FILES - 2;

// A server on a PC that uses the live database can't see the files on the live server's disk: a
// backup made there would list every such file as "MISSING". Files come from the live panel; the
// database records can still be downloaded anywhere.
export const FILES_ON_LIVE_MESSAGE =
  "This panel runs on a computer, not on the live server, so it can't reach the resumes and recordings kept on the live server's disk. Download this backup from the live panel instead (/admin or /hr → Settings → File storage). The database records can be downloaded here.";
async function filesOnLive(kind: BackupKind): Promise<boolean> {
  if (kind === "data" || !devServerOnSharedDatabase()) return false;
  const db = getDb();
  const [r, v] = await Promise.all([
    db.collection("applications").findOne({ "resume.storage": "disk" }, { projection: { _id: 1 } }),
    db.collection("aiInterviewRecordings").findOne({ storage: "disk" }, { projection: { _id: 1 } }),
  ]);
  return !!(r || v);
}

/**
 * What a backup would hold: { kind, files, bytes, tooLarge }, plus for data / all { resumes,
 * recordings, records, tables } and canDownload (data / all need full access). The database records
 * and a full backup always cover everything (no date range).
 */
export async function backupPlan(kind: unknown, { from, to }: { from?: string; to?: string } = {}, me: Me | null = null): Promise<BackupPlan> {
  if (!isBackupKind(kind)) throw new BackupError("Choose resumes, recordings, database records or a full backup");
  const canDownload = !FULL_ONLY_KINDS.includes(kind) || isFull(me);
  const plan = await planFor(kind, { from, to }, canDownload);
  return (await filesOnLive(kind)) ? { ...plan, filesOnLive: true, filesOnLiveMessage: FILES_ON_LIVE_MESSAGE } : plan;
}

async function planFor(kind: BackupKind, { from, to }: { from?: string; to?: string }, canDownload: boolean): Promise<BackupPlan> {
  if (kind === "resumes" || kind === "recordings") {
    const bad = backupRangeErrors(from, to);
    if (Object.keys(bad).length) throw new BackupError(Object.values(bad)[0], bad);
    const range = dayRange({ from, to });
    if (kind === "resumes") {
      const rows = await resumeRows(range);
      const bytes = resumeBytes(rows);
      return { kind, from: from || null, to: to || null, files: rows.length, bytes, tooLarge: tooBig(bytes, rows.length), canDownload };
    }
    const rows = await recordingRows(range);
    const bytes = recordingBytes(rows);
    return { kind, from: from || null, to: to || null, files: rows.length, bytes, tooLarge: tooBig(bytes, rows.length), canDownload };
  }
  const data = await dataPlan();
  if (kind === "data") return { kind, from: null, to: null, files: data.tables, bytes: 0, records: data.records, tables: data.tables, tooLarge: false, canDownload };
  const [res, recs] = await Promise.all([resumeRows({}), recordingRows({})]);
  const bytes = resumeBytes(res) + recordingBytes(recs);
  const files = res.length + recs.length + data.tables + 3;
  return { kind, from: null, to: null, files, bytes, resumes: res.length, recordings: recs.length, records: data.records, tables: data.tables, tooLarge: tooBig(bytes, files), canDownload };
}

// ---------- Signed link ----------

const sign = (body: string) => createHmac("sha256", `${authSecret()}:files-backup`).update(body).digest("base64url");
type LinkData = { p: "files-backup"; k: BackupKind; f: string; to: string; u: string; exp: number };

/** A download link valid for 15 minutes (the browser saves the file itself). */
export async function backupLink(kind: unknown, { from, to }: { from?: string; to?: string }, me: Me): Promise<BackupPlan & { url: string; expiresInMinutes: number }> {
  if (!isBackupKind(kind)) throw new BackupError("Choose resumes, recordings, database records or a full backup");
  if (FULL_ONLY_KINDS.includes(kind)) {
    if (!isFull(me)) throw new BackupError("Only admins with full access can download the database records or a full backup.", undefined, 403);
    from = "";
    to = "";
  }
  const plan = await backupPlan(kind, { from, to }, me);
  if (plan.filesOnLive) throw new BackupError(FILES_ON_LIVE_MESSAGE);
  if (!plan.files) throw new BackupError(`There are no ${kind} ${from || to ? "in these dates" : "to back up"}.`);
  if (plan.tooLarge) throw new BackupError(`That is ${(plan.bytes / 1073741824).toFixed(1)} GB, too much for one download. Choose a shorter date range.`);
  const data: LinkData = { p: "files-backup", k: kind, f: from || "", to: to || "", u: me.id, exp: Date.now() + BACKUP_LINK_MINUTES * 60_000 };
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  const t = `${body}.${sign(body)}`;
  return { ...plan, url: `/admin/account/backup?t=${encodeURIComponent(t)}`, expiresInMinutes: BACKUP_LINK_MINUTES };
}

export const EXPIRED_TEXT = "This download link has expired. Start the backup again in Settings → File storage.";

export function verifyBackupLink(t: string): LinkData {
  const [body, sig] = String(t || "").split(".");
  const ok = !!body && !!sig && sig.length === sign(body).length && timingSafeEqual(Buffer.from(sig), Buffer.from(sign(body)));
  if (!ok) throw new BackupError(EXPIRED_TEXT, undefined, 403);
  let d: LinkData;
  try {
    d = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw new BackupError(EXPIRED_TEXT, undefined, 403);
  }
  if (d.p !== "files-backup" || !isBackupKind(d.k) || !(d.exp > Date.now())) throw new BackupError(EXPIRED_TEXT, undefined, 403);
  return d;
}

// ---------- The zip ----------

type Zip = ReturnType<typeof zipWriter>;

/** Résumés into `zip` (under resumes/), with their index at `indexName`. */
async function addResumes(zip: Zip, out: PassThrough, range: ReturnType<typeof dayRange>, indexName: string) {
  const index: unknown[][] = [];
  for (const a of await resumeRows(range)) {
    if (out.destroyed) return;
    const buf = await readResumeFile(a.resume).catch(() => null);
    const file = `resumes/${safeName(a.position, 50)}/${safeName(a.name, 50)} - ${applicationRef(a._id)} - ${safeName(a.resume?.name || "resume", 80)}`;
    if (buf) await zip.add(file, () => [buf], { date: a.createdAt });
    index.push([applicationRef(a._id), a.name, a.position, new Date(a.createdAt).toISOString(), a.status, a.resume?.name ?? "", buf ? file : "MISSING: not stored anywhere"]);
  }
  const csv = Buffer.from(csvText([["Application", "Name", "Position", "Applied (UTC)", "Status", "File", "In this zip"], ...index]), "utf8");
  await zip.add(indexName, () => [csv]);
}

/** Recordings into `zip` (under recordings/), with their index at `indexName`. */
async function addRecordings(zip: Zip, out: PassThrough, range: ReturnType<typeof dayRange>, indexName: string) {
  const index: unknown[][] = [];
  const rows = await recordingRows(range);
  const ivIds = [...new Set(rows.map((r) => r._id.iv))];
  const ivs = new Map(
    (await getDb().collection<{ _id: string; candidate?: { name?: string }; position?: string; applicationId?: string }>("aiInterviews").find({ _id: { $in: ivIds } }, { projection: { candidate: 1, position: 1, applicationId: 1 } }).toArray()).map((i) => [i._id, i])
  );
  const chunks = getDb().collection<Pick<ChunkDoc, "_id" | "storage" | "ref" | "r2Set" | "seq" | "interviewId" | "segment">>("aiInterviewRecordings");
  for (const r of rows) {
    if (out.destroyed) return;
    const iv = ivs.get(r._id.iv);
    const ref = applicationRef(iv?.applicationId || r._id.iv);
    const pieces = await chunks.find({ interviewId: r._id.iv, segment: r._id.seg }, { projection: { storage: 1, ref: 1, r2Set: 1, seq: 1 } }).sort({ seq: 1 }).toArray();
    const ext = String(r.mime || "").includes("mp4") ? "mp4" : "webm";
    const file = `recordings/${safeName(iv?.candidate?.name, 50)} - ${safeName(iv?.position, 40)} - ${ref}/part ${r._id.seg + 1}.${ext}`;
    const each = async function* () {
      for (const p of pieces) yield await readChunk(p);
    };
    try {
      await zip.add(file, each, { date: r.at });
      index.push([ref, iv?.candidate?.name ?? "", iv?.position ?? "", r._id.seg + 1, new Date(r.at).toISOString(), file]);
    } catch (err) {
      // A piece that can't be read before anything of this file was written: noted in the index and
      // the rest of the backup goes on. Half-written: the download is stopped.
      if (out.destroyed || (err as PartialError).partial) throw err;
      index.push([ref, iv?.candidate?.name ?? "", iv?.position ?? "", r._id.seg + 1, new Date(r.at).toISOString(), `MISSING: ${err instanceof Error ? err.message : err}`.slice(0, 200)]);
    }
  }
  const csv = Buffer.from(csvText([["Application", "Candidate", "Position", "Part", "Recorded (UTC)", "In this zip"], ...index]), "utf8");
  await zip.add(indexName, () => [csv]);
}

/** Every database collection as data/<name>.json plus data/README.txt. */
async function addData(zip: Zip, out: PassThrough) {
  const rows: [string, number][] = [];
  for (const name of await dataCollections()) {
    if (out.destroyed) return;
    const { buf, count } = await collectionJson(name);
    await zip.add(`data/${name}.json`, () => [buf]);
    rows.push([name, count]);
  }
  // Built once: the zip reads every entry twice (checksum, then data).
  const readme = Buffer.from(DATA_README(new Date().toISOString(), rows), "utf8");
  await zip.add("data/README.txt", () => [readme]);
}

const NAMES: Record<BackupKind, string> = { resumes: "resumes", recordings: "recordings", data: "database", all: "full-backup" };

/** The zip of a signed link, as a stream for the download route; `me`: the signed-in user. */
export async function backupStream(t: string, me: Me | null): Promise<{ name: string; stream: PassThrough }> {
  const d = verifyBackupLink(t);
  if (!me || me.id !== d.u) throw new BackupError(EXPIRED_TEXT, undefined, 403);
  // The whole database only while the user who asked for it still has full access.
  if (FULL_ONLY_KINDS.includes(d.k) && !isFull(me)) throw new BackupError("Only admins with full access can download the database records or a full backup.", undefined, 403);
  const full = FULL_ONLY_KINDS.includes(d.k) || (!d.f && !d.to);
  const range = full ? {} : dayRange({ from: d.f, to: d.to });
  const stamp = new Date().toISOString().slice(0, 10);
  const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const name = FULL_ONLY_KINDS.includes(d.k) ? `ukvalley-${NAMES[d.k]}-${stamp}.zip` : `ukvalley-${NAMES[d.k]}-${day(d.f) || "start"}-to-${day(d.to) || stamp}.zip`;
  const out = new PassThrough({ highWaterMark: 1024 * 1024 });
  const zip = zipWriter(out);
  void (async () => {
    try {
      if (d.k === "resumes") await addResumes(zip, out, range, "index.csv");
      else if (d.k === "recordings") await addRecordings(zip, out, range, "index.csv");
      else if (d.k === "data") await addData(zip, out);
      else {
        await addData(zip, out);
        await addResumes(zip, out, {}, "resumes-index.csv");
        await addRecordings(zip, out, {}, "recordings-index.csv");
      }
      if (out.destroyed) return;
      await zip.finish();
      out.end();
      // A complete backup: the reminder note waits another week.
      for (const k of d.k === "all" ? ["resumes", "recordings", "data"] : [d.k]) await recordBackup(k, { full, by: d.u });
    } catch (err) {
      // Headers already sent: end the connection, so the browser shows the download as failed
      // instead of saving a broken zip.
      console.error(`File backup (${d.k}) stopped: ${err instanceof Error ? err.message : err}`);
      out.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  })();
  return { name, stream: out };
}
