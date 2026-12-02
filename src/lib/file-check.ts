import "server-only";
import { ObjectId } from "mongodb";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { applicationRef } from "@/lib/application-status-emails";
import * as blobs from "@/lib/blob-store";
import { storedResumeIdsOf } from "@/lib/resume-files";
import { STORE_LABELS, chunkStoreOf, type StoreId } from "@/lib/storage-shared";

// Settings → File storage → "Check all files" (as GrowthValley's fileBackupService.checkFiles):
// is every résumé and every AI interview recording really stored? Lists what is missing, so HR
// can ask the candidate / upload it again in time. Nothing here changes or deletes a file.
// READ-ONLY on the AI interview collections ("aiInterviews", "aiInterviewRecordings" and the
// GridFS bucket "aiRecordings"), which belong to the AI interview code. Files are looked for in
// their own place (Settings → File storage: MongoDB, server disk, S3 or R2) and then anywhere else;
// files kept in a bucket (S3 / R2) are trusted (checking every object would take one request each),
// as GrowthValley trusts R2.

const LIST_MAX = 500;

export type FileCheckResult = {
  at: string;
  resumes: {
    total: number;
    stored: number;
    missingCount: number;
    missing: { id: string; ref: string; name: string; position: string; appliedAt: string; file: string; storage: string }[];
  };
  recordings: {
    parts: number;
    stored: number;
    missing: { key: string; interviewId: string; candidate: string; position: string; part: number; pieces: number; missingPieces: number }[];
    interviewsWithout: { interviewId: string; candidate: string; position: string; completedAt: string | null }[];
  };
};

type AppRow = { _id: string; name: string; position: string; createdAt: Date; resume?: { fileId?: string; name?: string; storage?: StoreId; r2Set?: string } };
type ChunkRow = { _id: string; interviewId: string; segment: number; seq: number; storage: string; ref: string; r2Set?: string | null };
type IvRow = { _id: string; candidate?: { name?: string }; position?: string; completedAt?: Date; mode?: string; recording?: { deletedAt?: Date } };

const iso = (d: Date | undefined | null) => (d ? new Date(d).toISOString() : null);

export async function checkFiles(): Promise<FileCheckResult> {
  if (!hasDatabaseUrl()) throw new Error("The database is not configured (MONGODB_URI).");
  const db = getDb();

  // Résumés: every application that has one, and whether its GridFS file exists.
  const apps = await db
    .collection<AppRow>("applications")
    .find({ "resume.fileId": { $nin: [null, ""] } }, { projection: { name: 1, position: 1, createdAt: 1, resume: 1 } })
    .sort({ createdAt: -1 })
    .toArray();
  const found = await storedResumeIdsOf(apps.map((a) => ({ id: a._id, resume: a.resume })));
  const missingResumes = apps
    .filter((a) => !found.has(a._id))
    .map((a) => ({ id: a._id, ref: applicationRef(a._id), name: a.name, position: a.position, appliedAt: iso(a.createdAt) ?? "", file: a.resume?.name ?? "", storage: STORE_LABELS[a.resume?.storage ?? "database"] ?? "" }));

  // Recordings: each part (interview + segment) and its chunks; a GridFS chunk whose file is gone,
  // or a gap in the chunk numbers, is a missing piece.
  const chunks = await db
    .collection<ChunkRow>("aiInterviewRecordings")
    .find({}, { projection: { interviewId: 1, segment: 1, seq: 1, storage: 1, ref: 1, r2Set: 1 } })
    .toArray();
  const gridIds = chunks.filter((c) => chunkStoreOf(c.storage) === "database" && ObjectId.isValid(c.ref)).map((c) => c.ref);
  const gridFound = new Set<string>();
  for (let i = 0; i < gridIds.length; i += 5000) {
    const files = await db
      .collection("aiRecordings.files")
      .find({ _id: { $in: gridIds.slice(i, i + 5000).map((x) => new ObjectId(x)) } }, { projection: { _id: 1 } })
      .toArray();
    for (const f of files) gridFound.add(String(f._id));
  }
  const parts = new Map<string, { interviewId: string; segment: number; seqs: Set<number>; lost: number }>();
  for (const c of chunks) {
    const key = `${c.interviewId}:${c.segment}`;
    const p = parts.get(key) ?? { interviewId: c.interviewId, segment: c.segment, seqs: new Set<number>(), lost: 0 };
    p.seqs.add(c.seq);
    const place = chunkStoreOf(c.storage);
    // In a bucket: trusted. In MongoDB: its GridFS file. On the disk (or not found in MongoDB): looked for everywhere.
    if (place === "database" ? !gridFound.has(String(c.ref)) && !(await blobs.locate("recordings", c._id, { storage: "database", ref: c.ref }).catch(() => null)) : place === "disk" && !(await blobs.locate("recordings", c._id, { storage: "disk" }).catch(() => null))) p.lost += 1;
    parts.set(key, p);
  }
  const ivIds = [...new Set(chunks.map((c) => c.interviewId))];
  const ivCol = db.collection<IvRow>("aiInterviews");
  const ivs = new Map(
    (await ivCol.find({ _id: { $in: ivIds } }, { projection: { candidate: 1, position: 1 } }).toArray()).map((i) => [i._id, i])
  );
  const missingRecs: FileCheckResult["recordings"]["missing"] = [];
  let storedParts = 0;
  for (const [key, p] of parts) {
    const max = Math.max(...p.seqs);
    const gaps = max + 1 - p.seqs.size;
    const lost = p.lost + gaps;
    if (!lost) {
      storedParts += 1;
      continue;
    }
    const iv = ivs.get(p.interviewId);
    missingRecs.push({ key, interviewId: p.interviewId, candidate: iv?.candidate?.name ?? "", position: iv?.position ?? "", part: p.segment + 1, pieces: max + 1, missingPieces: lost });
  }

  // Completed video interviews with no recording at all (written interviews have none by design;
  // a recording HR deleted is not missing).
  const withRec = new Set(ivIds);
  const without = (
    await ivCol
      .find({ status: "completed", mode: { $ne: "text" }, "recording.deletedAt": { $exists: false } }, { projection: { candidate: 1, position: 1, completedAt: 1 } })
      .sort({ completedAt: -1 })
      .toArray()
  )
    .filter((i) => !withRec.has(i._id))
    .map((i) => ({ interviewId: i._id, candidate: i.candidate?.name ?? "", position: i.position ?? "", completedAt: iso(i.completedAt) }));

  return {
    at: new Date().toISOString(),
    resumes: { total: apps.length, stored: apps.length - missingResumes.length, missingCount: missingResumes.length, missing: missingResumes.slice(0, LIST_MAX) },
    recordings: { parts: parts.size, stored: storedParts, missing: missingRecs.slice(0, LIST_MAX), interviewsWithout: without.slice(0, LIST_MAX) },
  };
}
