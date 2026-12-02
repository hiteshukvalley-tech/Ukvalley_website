import "server-only";
import { createHash } from "node:crypto";
import { getDb } from "@/lib/db/client";
import * as blobs from "@/lib/blob-store";
import { checkWritable } from "@/lib/files-dir";
import { NOT_LIVE_DISK_TEXT, notTheLiveDisk } from "@/lib/run-mode";
import { CHOOSE_STORE_TEXT, STORE_LABELS, chunkStoreOf, isStore, type FileArea, type MoveCounter, type MoveStatus, type StoreId } from "@/lib/storage-shared";
import { countsByStore, databaseUsage, getStorageSettings, markDatabaseFull, storeFor } from "@/lib/storage-usage";

// Settings → File storage → "Move existing files" (GrowthValley's storageMoveService): copies every
// résumé and / or finished recording that is not yet in the chosen place, checks the copy byte for
// byte, records the new place on the application / recording chunk, and only then deletes the old
// copy. Runs in the background job queue (file-jobs.ts, one move at a time); the page shows its
// progress. A file that can't be moved stays where it is and keeps working. Recordings still being
// recorded are skipped (moved later). The running / last move is kept in "settings" / "fileStorageMove".

const STATUS_ID = "fileStorageMove";
/** A move whose progress was not saved for this long stopped (the server restarted): a new one may start. */
const STALE_MS = 10 * 60_000;
const settings = () => getDb().collection<{ _id: string; value?: MoveStatus; beat?: Date }>("settings");

export class MoveError extends Error {}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const note = (j: MoveStatus, text: string) => {
  if (j.errors.length < 8) j.errors.push(String(text).slice(0, 300));
};
// MongoDB Atlas refuses writes once the plan's storage is used up (code 8000); deletes still work.
const isQuotaFull = (err: unknown) => {
  const e = err as { code?: number; message?: string; errorResponse?: { errmsg?: string } };
  return e?.code === 8000 || /over your space quota/i.test(e?.message || "") || /over your space quota/i.test(e?.errorResponse?.errmsg || "");
};
type Target = { storage: StoreId; r2Set: string | null };
const sameTarget = (storage: StoreId, r2Set: string | null | undefined, t: Target) => storage === t.storage && (t.storage !== "r2" || (r2Set || null) === (t.r2Set || null));

/** The running or last move, or null. */
export async function moveStatus(): Promise<MoveStatus | null> {
  const doc = await settings().findOne({ _id: STATUS_ID }).catch(() => null);
  const v = doc?.value ?? null;
  if (v?.running && doc?.beat && Date.now() - new Date(doc.beat).getTime() > STALE_MS) return { ...v, running: false, errors: [...v.errors, "The move stopped (the server restarted). Start it again to move the rest."].slice(0, 9) };
  return v;
}

const save = (j: MoveStatus) => settings().updateOne({ _id: STATUS_ID }, { $set: { value: j, beat: new Date() } }, { upsert: true });

/** Copies into the target and reads it back: throws when the copy is not identical. */
async function copyChecked(area: FileArea, key: string, buffer: Buffer, t: Target, extra: { fileName?: string; contentType?: string; interviewId?: string } = {}) {
  const saved = await blobs.put(area, t.storage, key, buffer, { r2Set: t.r2Set, ...extra });
  const back = await blobs.get(area, { storage: saved.storage, r2Set: saved.r2Set, ref: saved.ref }, key);
  if (!back || sha(back) !== sha(buffer)) throw new Error("the copy could not be read back identically");
  return saved;
}

// Only the files not yet recorded in the target (the automatic move: cheap, nothing is re-read).
const resumeNotIn = (t: Target): Record<string, unknown> => (t.storage === "database" ? { "resume.storage": { $nin: ["database", null] } } : { "resume.storage": { $ne: t.storage } });
const chunkNotIn = (t: Target) => (t.storage === "database" ? { storage: { $nin: ["gridfs", "database"] } } : { storage: { $ne: t.storage } });

type AppRow = { _id: string; resume: { fileId: string; storage?: StoreId; r2Set?: string; name?: string; contentType?: string } };

async function moveResumes(j: MoveStatus, t: Target, pendingOnly: boolean) {
  const apps = getDb().collection<AppRow>("applications");
  const filter = { "resume.fileId": { $nin: [null, ""] }, ...(pendingOnly ? resumeNotIn(t) : {}) };
  j.resumes.total = await apps.countDocuments(filter);
  for await (const app of apps.find(filter, { projection: { resume: 1 } })) {
    j.resumes.done += 1;
    if (j.resumes.done % 10 === 0) await save(j).catch(() => {});
    const r = app.resume;
    const key = String(r.fileId);
    const hint = { storage: isStore(r.storage) ? r.storage : ("database" as StoreId), r2Set: r.r2Set ?? null };
    const setPlace = (s: blobs.Saved | Target) =>
      apps.updateOne({ _id: app._id, "resume.fileId": r.fileId }, s.storage === "database" ? { $unset: { "resume.storage": "", "resume.r2Set": "" } } : s.r2Set ? { $set: { "resume.storage": s.storage, "resume.r2Set": s.r2Set } } : { $set: { "resume.storage": s.storage }, $unset: { "resume.r2Set": "" } });
    try {
      const found = await blobs.read("resumes", key, hint);
      if (!found) {
        j.resumes.missing += 1;
        continue;
      }
      if (sameTarget(found.storage, found.r2Set, t)) {
        // Already there: only make sure the application says so.
        if (!sameTarget(hint.storage, hint.r2Set, t)) await setPlace(t);
        j.resumes.already += 1;
        continue;
      }
      const saved = await copyChecked("resumes", key, found.buffer, t, { fileName: r.name, contentType: r.contentType });
      let res: { matchedCount: number };
      let oldRemoved = false;
      try {
        res = await setPlace(saved);
      } catch (err) {
        if (!isQuotaFull(err)) throw err;
        markDatabaseFull();
        // The database is full, so the application can't be changed yet. The new copy is verified:
        // delete the old copy first (deleting is allowed when full, and frees space), then try again.
        // Reading finds the file in its new place even if the record still names the old one.
        await blobs.remove("resumes", found, key);
        oldRemoved = true;
        res = await setPlace(saved).catch((e) => {
          if (!isQuotaFull(e)) throw e;
          note(j, "The database was full, so some files were moved before their records could be updated; they still open. Run the move again later to update the records.");
          return { matchedCount: 1 };
        });
      }
      if (!res.matchedCount) {
        // The résumé was replaced or the application deleted meanwhile: drop the new copy.
        await blobs.remove("resumes", saved, key).catch(() => {});
        continue;
      }
      if (!oldRemoved) await blobs.remove("resumes", found, key).catch((err) => note(j, `Resume ${key}: moved, but the old copy was not deleted (${err instanceof Error ? err.message : err})`));
      j.resumes.moved += 1;
      j.bytes += found.buffer.length;
    } catch (err) {
      j.resumes.failed += 1;
      note(j, `Resume of application ${app._id}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

type ChunkRow = { _id: string; interviewId: string; storage: string; ref: string; r2Set?: string | null };
/** Interviews whose recording may be moved: not being recorded now. */
const BUSY_INTERVIEW = ["in_progress", "interrupted", "scheduled", "unscheduled", "accommodation"];

async function moveRecordings(j: MoveStatus, t: Target, pendingOnly: boolean) {
  const db = getDb();
  const chunks = db.collection<ChunkRow>("aiInterviewRecordings");
  const ivIds: string[] = await chunks.distinct("interviewId", pendingOnly ? chunkNotIn(t) : {});
  const busy = new Set((await db.collection<{ _id: string }>("aiInterviews").find({ _id: { $in: ivIds }, status: { $in: BUSY_INTERVIEW } }, { projection: { _id: 1 } }).toArray()).map((i) => i._id));
  const ids = ivIds.filter((id) => !busy.has(id));
  j.recordings.total = ids.length;
  const storageValue = t.storage === "database" ? "gridfs" : t.storage;
  for (const iv of ids) {
    j.recordings.done += 1;
    await save(j).catch(() => {});
    let moved = 0;
    let missing = 0;
    let failed = 0;
    for await (const c of chunks.find({ interviewId: iv }).sort({ segment: 1, seq: 1 })) {
      const hint = { storage: chunkStoreOf(c.storage), r2Set: c.r2Set ?? null, ref: c.ref };
      if (sameTarget(hint.storage, hint.r2Set, t)) continue;
      try {
        const found = await blobs.read("recordings", c._id, hint);
        if (!found) {
          missing += 1;
          continue;
        }
        let saved: blobs.Saved | null = null;
        if (!sameTarget(found.storage, found.r2Set, t)) {
          saved = await copyChecked("recordings", c._id, found.buffer, t, { interviewId: iv });
          j.bytes += found.buffer.length;
        }
        const place = saved ?? { storage: t.storage, r2Set: t.r2Set, ref: found.ref ?? c.ref };
        const setPlace = () =>
          chunks.updateOne(
            { _id: c._id, storage: c.storage, ref: c.ref },
            place.r2Set ? { $set: { storage: storageValue, ref: place.ref ?? c.ref, r2Set: place.r2Set } } : { $set: { storage: storageValue, ref: place.ref ?? c.ref }, $unset: { r2Set: "" } }
          );
        let res: { matchedCount: number };
        let oldRemoved = false;
        try {
          res = await setPlace();
        } catch (err) {
          if (!isQuotaFull(err) || !saved) throw err;
          markDatabaseFull();
          oldRemoved = true;
          await blobs.remove("recordings", found, c._id).catch(() => {});
          res = await setPlace().catch((e) => {
            if (!isQuotaFull(e)) throw e;
            note(j, "The database was full, so some files were moved before their records could be updated; they still play. Run the move again later to update the records.");
            return { matchedCount: 1 };
          });
        }
        if (!res.matchedCount) {
          // The recording was deleted or changed while it was being moved.
          if (saved && !oldRemoved) await blobs.remove("recordings", saved, c._id).catch(() => {});
          continue;
        }
        if (saved && !oldRemoved) await blobs.remove("recordings", found, c._id).catch((err) => note(j, `Recording piece ${c._id}: moved, but the old copy was not deleted (${err instanceof Error ? err.message : err})`));
        moved += 1;
      } catch (err) {
        failed += 1;
        note(j, `Recording ${iv}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (failed) j.recordings.failed += 1;
    else if (moved) j.recordings.moved += 1;
    else if (!missing) j.recordings.already += 1;
    if (missing) {
      j.recordings.missingPieces = (j.recordings.missingPieces ?? 0) + missing;
      if (!moved && !failed) j.recordings.missing += 1;
      note(j, `Recording ${iv}: ${missing} piece(s) were not stored anywhere (that part of the video can't be played).`);
    }
  }
}

const counter = (): MoveCounter => ({ total: 0, done: 0, moved: 0, already: 0, missing: 0, failed: 0 });

/**
 * Checks a move request and marks it as running; the job queue then runs it (file-jobs.ts).
 * `area`: resumes | recordings | all; `to`: database | disk | s3 | r2.
 */
export async function startMove(area: unknown, to: unknown, by: string): Promise<MoveStatus> {
  const now = await moveStatus();
  if (now?.running) throw new MoveError("A move is already running. Wait until it has finished.");
  // A developer's server on a PC with the shared database would move the live files onto the PC.
  if (notTheLiveDisk() && to === "disk") throw new MoveError(`Files can't be moved from here. ${NOT_LIVE_DISK_TEXT}`);
  if (area !== "resumes" && area !== "recordings" && area !== "all") throw new MoveError("Choose resumes, recordings or both.");
  if (!isStore(to)) throw new MoveError(CHOOSE_STORE_TEXT);
  if (to === "r2" && !blobs.r2Ready()) throw new MoveError("Cloudflare R2 is not set up yet: add a bucket in Settings → Connected services first.");
  if (to === "s3" && !blobs.s3Ready()) throw new MoveError("Amazon S3 is not set up yet: add a bucket in Settings → Connected services → Interview recordings first.");
  if (to === "disk") {
    try {
      await checkWritable();
    } catch (e) {
      throw new MoveError(e instanceof Error ? e.message : "The server folder can't be written.");
    }
  }
  if (to === "database") {
    // Moving into the database must not fill it: refuse when the files would not fit.
    const [counts, s] = await Promise.all([countsByStore(), getStorageSettings()]);
    const db = await databaseUsage(s.dbQuotaMb, true).catch(() => null);
    const areas: FileArea[] = area === "all" ? ["resumes", "recordings"] : [area];
    const incoming = areas.reduce((n, a) => n + counts[a].disk.bytes + counts[a].r2.bytes + counts[a].s3.bytes, 0);
    if (db && db.usedBytes + incoming > db.quotaBytes * 0.9) {
      throw new MoveError(`These files (about ${Math.round(incoming / 1048576)} MB) would fill the database (${Math.round(db.usedBytes / 1048576)} of ${Math.round(db.quotaBytes / 1048576)} MB used). Keep them on the server disk or in Cloudflare R2.`);
    }
  }
  const j: MoveStatus = {
    running: true, area, to, toLabel: STORE_LABELS[to], resumes: counter(), recordings: { ...counter(), missingPieces: 0 },
    bytes: 0, errors: [], startedAt: new Date().toISOString(), finishedAt: null, by,
  };
  // Taken atomically: two clicks at once can't both start a move.
  const res = await settings().updateOne(
    { _id: STATUS_ID, $or: [{ "value.running": { $ne: true } }, { beat: { $lt: new Date(Date.now() - STALE_MS) } }] },
    { $set: { value: j, beat: new Date() } },
    { upsert: false }
  );
  if (!res.matchedCount) {
    try {
      await settings().insertOne({ _id: STATUS_ID, value: j, beat: new Date() });
    } catch {
      throw new MoveError("A move is already running. Wait until it has finished.");
    }
  }
  return j;
}

/** Runs the move marked as running (job handler). `pendingOnly`: only files not recorded in the target. */
export async function runMove(pendingOnly = false): Promise<MoveStatus | null> {
  const j = (await settings().findOne({ _id: STATUS_ID }))?.value;
  if (!j?.running) return null;
  let target: Target = { storage: j.to, r2Set: null };
  try {
    if (j.to === "r2") target = { storage: "r2", r2Set: await blobs.r2ActiveSet() };
    if (j.area !== "recordings") await moveResumes(j, target, pendingOnly);
    if (j.area !== "resumes") await moveRecordings(j, target, pendingOnly);
  } catch (err) {
    note(j, err instanceof Error ? err.message : String(err));
  } finally {
    j.running = false;
    j.finishedAt = new Date().toISOString();
    console.log(`File move to ${STORE_LABELS[j.to]}: resumes ${j.resumes.moved} moved / ${j.resumes.failed} failed, recordings ${j.recordings.moved} moved / ${j.recordings.failed} failed`);
    await save(j).catch(() => {});
  }
  return j;
}

// ---------- Automatic move ----------
// Every 10 minutes (file-jobs.ts): résumés and finished recordings that are not in the place chosen
// in Settings → File storage are moved there with the same checked copy as above. Only the files not
// yet there are read. Nothing is moved INTO the database automatically. Production only (never on a
// developer's PC that uses the live database); AUTO_MOVE_FILES=off switches it off.
export const AUTO_MOVE_EVERY_MS = 10 * 60_000;
export const autoMoveOn = () => process.env.NODE_ENV === "production" && !notTheLiveDisk() && !/^(off|false|0|no)$/i.test(process.env.AUTO_MOVE_FILES?.trim() ?? "");

export async function runAutoMove(): Promise<void> {
  if (!autoMoveOn()) return;
  const db = getDb();
  for (const area of ["resumes", "recordings"] as const) {
    if ((await moveStatus())?.running) return;
    const target = await storeFor(area);
    if (target.storage === "database" || target.fallback) continue;
    const pending =
      area === "resumes"
        ? await db.collection("applications").findOne({ "resume.fileId": { $nin: [null, ""] }, "resume.storage": { $ne: target.storage } }, { projection: { _id: 1 } })
        : await db.collection("aiInterviewRecordings").findOne(chunkNotIn({ storage: target.storage, r2Set: null }), { projection: { _id: 1 } });
    if (!pending) continue;
    try {
      await startMove(area, target.storage, "Automatic move");
      await runMove(true);
    } catch (e) {
      console.error(`Automatic file move: ${e instanceof Error ? e.message : e}`);
    }
  }
}
