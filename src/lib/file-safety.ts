import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import * as blobs from "@/lib/blob-store";
import { fileJobsAllowed } from "@/lib/run-mode";
import { BACKUP_DAYS, type AlertItem } from "@/lib/storage-shared";

// Two permanent safety nets for files on the server disk (GrowthValley's fileSafetyService):
//
// 1. Files folder check. Résumés and recordings saved on the server disk are the only copy. A
//    redeploy that empties or replaces the folder (on Render: every deploy without a persistent
//    disk) was only noticed when someone opened a résumé. Now the server checks a sample of the
//    saved files shortly after every start and every 6 hours (file-jobs.ts); when files are missing,
//    a red note shows at the top of every admin and HR page.
// 2. Backup reminder. When files are kept on the server disk and nobody downloaded a full backup
//    (Settings → File storage → Download a backup) for 7 days, an amber note says so.
//
// Not on a developer's PC with the shared database (its disk is not the live one). FILE_SAFETY_CHECK=off
// switches both off. Results are kept in "settings" so every server instance shows them.

const SAMPLE = 300;
const CHECK_ID = "fileSafety";
const BACKUP_ID = "fileBackup";

type CheckResult = { at: Date; checked: number; missing: number; examples: string[] };
const settings = () => getDb().collection<{ _id: string; [k: string]: unknown }>("settings");

const enabled = () => fileJobsAllowed() && !/^(off|0|false|no)$/i.test(process.env.FILE_SAFETY_CHECK?.trim() ?? "") && hasDatabaseUrl();

/** Checks up to SAMPLE résumés and recording chunks recorded as being on the server disk. */
export async function checkDiskFiles(): Promise<CheckResult | null> {
  if (!enabled()) return null;
  const db = getDb();
  const resumes = await db
    .collection("applications")
    .aggregate<{ key: string; name?: string }>([
      { $match: { "resume.storage": "disk", "resume.fileId": { $nin: [null, ""] } } },
      { $sample: { size: SAMPLE } },
      { $project: { key: "$resume.fileId", name: 1 } },
    ])
    .toArray();
  const recs = await db
    .collection("aiInterviewRecordings")
    .aggregate<{ _id: string }>([{ $match: { storage: "disk" } }, { $sample: { size: 40 } }, { $project: { _id: 1 } }])
    .toArray();
  let missing = 0;
  const examples: string[] = [];
  for (const r of resumes) {
    if (!(await blobs.has("resumes", { storage: "disk" }, String(r.key)).catch(() => false))) {
      missing += 1;
      if (examples.length < 5) examples.push(`resume of ${r.name || "an applicant"}`);
    }
  }
  for (const r of recs) {
    if (!(await blobs.has("recordings", { storage: "disk" }, r._id).catch(() => false))) {
      missing += 1;
      if (examples.length < 5) examples.push("an interview recording");
    }
  }
  const result: CheckResult = { at: new Date(), checked: resumes.length + recs.length, missing, examples };
  await settings().updateOne({ _id: CHECK_ID }, { $set: { last: result } }, { upsert: true });
  if (missing) console.error(`FILES CHECK: ${missing} of ${result.checked} files recorded on the server disk are missing (${examples.join(", ")}). Was the files folder replaced by a redeploy? Restore it from the latest backup.`);
  return result;
}

/** A finished backup download (Settings → File storage). Full = no date range. */
export async function recordBackup(kind: string, { full, by }: { full: boolean; by?: string }) {
  if (!full) return;
  await settings()
    .updateOne({ _id: BACKUP_ID }, { $set: { [kind]: { at: new Date(), by: by ?? "" } } }, { upsert: true })
    .catch((e) => console.error(`Backup time not saved: ${e instanceof Error ? e.message : e}`));
}

/** { resumes, recordings, data } dates of the last full backups. */
export async function lastBackups(): Promise<{ resumes: Date | null; recordings: Date | null; data: Date | null }> {
  const doc = (await settings().findOne({ _id: BACKUP_ID }).catch(() => null)) as Record<string, { at?: Date } | undefined> | null;
  return { resumes: doc?.resumes?.at ?? null, recordings: doc?.recordings?.at ?? null, data: doc?.data?.at ?? null };
}

const daysAgo = (d: Date | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : null);

/** Items for the note at the top of the panels (storage-usage.ts storageAlertItems). */
export async function fileSafetyAlerts({ diskInUse }: { diskInUse: boolean }): Promise<AlertItem[]> {
  if (!enabled()) return [];
  const items: AlertItem[] = [];
  const last = ((await settings().findOne({ _id: CHECK_ID }).catch(() => null)) as { last?: CheckResult } | null)?.last;
  if (last?.missing) {
    items.push({
      store: "files",
      level: "critical",
      message: `${last.missing} of ${last.checked} checked files that should be on the server disk are missing (for example the ${last.examples[0] || "resume of an applicant"}). The files folder may have been replaced by a redeploy (on Render the disk is wiped without a persistent disk). Do not delete anything: restore the folder from your latest backup, then use "Check all files" in Settings → File storage.`,
    });
  }
  if (diskInUse) {
    const db = getDb();
    const [resumesOnDisk, recordingsOnDisk] = await Promise.all([
      db.collection("applications").findOne({ "resume.storage": "disk", "resume.fileId": { $nin: [null, ""] } }, { projection: { _id: 1 } }),
      db.collection("aiInterviewRecordings").findOne({ storage: "disk" }, { projection: { _id: 1 } }),
    ]);
    if (resumesOnDisk || recordingsOnDisk) {
      const b = await lastBackups();
      const ages = [...(resumesOnDisk ? [daysAgo(b.resumes)] : []), ...(recordingsOnDisk ? [daysAgo(b.recordings)] : [])];
      const oldest = ages.includes(null) ? null : Math.max(...(ages as number[]));
      if (oldest === null || oldest >= BACKUP_DAYS) {
        items.push({
          store: "backup",
          level: "warning",
          message: `${oldest === null ? "No full backup of the resumes and recordings has been downloaded yet." : `The last full backup is ${oldest} days old.`} They are kept only on the server disk: download a backup of both (Settings → File storage → Download a backup) at least every ${BACKUP_DAYS} days, and always before a redeploy.`,
        });
      }
    }
  }
  return items;
}
