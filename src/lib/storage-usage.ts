import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { integrationKey } from "@/lib/integration-keys";
import { r2Ready, s3Ready } from "@/lib/blob-store";
import { checkWritable, diskSpace, setFolderConfig } from "@/lib/files-dir";
import { notTheLiveDisk } from "@/lib/run-mode";
import {
  CHOOSE_STORE_TEXT, DB_QUOTA_RANGE, DEFAULT_DB_QUOTA_MB, DEFAULT_WARN_PERCENT, FILE_AREAS, STORES, WARN_RANGE, diskAlert, isStore, storageAlert, worstAlert,
  type AlertItem, type CountsByStore, type FileArea, type StorageSettings, type StoreId,
} from "@/lib/storage-shared";

// Settings → File storage (GrowthValley's storageSettingsService): where NEW résumés and NEW AI
// interview recordings are saved (MongoDB, the server disk, Amazon S3 or Cloudflare R2), changeable
// at any time; how full the database (and the server disk) is; the warning settings. Files already
// saved stay where they are (each remembers its place) until HR moves them (storage-move.ts).
// Setting "fileStorage": { resumes, recordings, dbQuotaMb, warnPercent, diskDir, oldDiskDirs }.
//
// Defaults: résumés in MongoDB; recordings where Connected services → Interview recordings says
// (MongoDB or S3). GrowthValley defaults to its server disk; Ukvalley never does, because Render
// wipes the disk on every deploy and restart (see files-dir.ts).

const SETTINGS_ID = "fileStorage";
type SettingsDoc = {
  _id: string;
  dbQuotaMb?: number;
  warnPercent?: number;
  resumes?: StoreId | null;
  recordings?: StoreId | null;
  diskDir?: string;
  oldDiskDirs?: string[];
  updatedAt?: Date;
  updatedBy?: string;
};
const settingsCol = () => getDb().collection<SettingsDoc>("settings");

const g = globalThis as unknown as { _fileStorage?: { at: number; doc: SettingsDoc | null } };
const FRESH_MS = 30_000;

/** The saved File storage setting (cached 30 seconds; also sets the server-disk folder). */
async function loadDoc(fresh = false): Promise<SettingsDoc | null> {
  const c = g._fileStorage;
  if (!fresh && c && Date.now() - c.at < FRESH_MS) return c.doc;
  const doc = hasDatabaseUrl() ? await settingsCol().findOne({ _id: SETTINGS_ID }).catch(() => c?.doc ?? null) : null;
  g._fileStorage = { at: Date.now(), doc };
  setFolderConfig(doc ?? {});
  return doc;
}
export const reloadStorageSettings = () => loadDoc(true);

export type FileStorageSettings = StorageSettings & { resumes: StoreId | null; recordings: StoreId | null; updatedAt: string | null; updatedBy: string };

export async function getStorageSettings(): Promise<FileStorageSettings> {
  const doc = await loadDoc();
  return {
    dbQuotaMb: doc?.dbQuotaMb ?? DEFAULT_DB_QUOTA_MB,
    warnPercent: doc?.warnPercent ?? DEFAULT_WARN_PERCENT,
    resumes: isStore(doc?.resumes) ? doc!.resumes! : null,
    recordings: isStore(doc?.recordings) ? doc!.recordings! : null,
    updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
    updatedBy: doc?.updatedBy ?? "",
  };
}

/** Whether a store can take new files now. */
/** Whether a store can take new files now (the disk: not on a developer's PC that uses the live database). */
export const storeReady = (s: StoreId) => (s === "r2" ? r2Ready() : s === "s3" ? s3Ready() : s === "disk" ? !notTheLiveDisk() : true);

/** Where new recordings go when nothing is chosen in File storage: Connected services → Interview recordings. */
/**
 * Recordings with nothing chosen in Settings → File storage: a bucket when one is set up (a
 * 25-minute recording is 60–90 MB, which fills a small MongoDB plan in a few interviews; QA #35).
 * RECORDING_STORAGE=s3 picks S3; otherwise Cloudflare R2, then S3, when set up; else MongoDB.
 */
const recordingDefault = (): StoreId => {
  if (integrationKey("RECORDING_STORAGE") === "s3" && s3Ready()) return "s3";
  if (integrationKey("RECORDING_STORAGE") === "gridfs") return "database";
  if (r2Ready()) return "r2";
  if (s3Ready()) return "s3";
  return "database";
};

/**
 * Where a new file of `area` goes: { storage, fallback? }. Nothing chosen: résumés → MongoDB,
 * recordings → the Connected services choice. A bucket chosen but no longer set up: MongoDB
 * (fallback: true) — never the disk, which Render wipes.
 */
export async function storeFor(area: FileArea): Promise<{ storage: StoreId; fallback?: true }> {
  const s = await getStorageSettings();
  const chosen = s[area] ?? (area === "recordings" ? recordingDefault() : "database");
  if (!storeReady(chosen)) return { storage: "database", fallback: true };
  return { storage: chosen };
}

/** Saves the choices and the warning settings. Returns field errors (empty when saved). */
export async function saveStorageSettings(v: Partial<StorageSettings & { resumes: string; recordings: string }>, by: string): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  const $set: Record<string, unknown> = { updatedAt: new Date(), updatedBy: by };
  for (const area of FILE_AREAS) {
    const want = v[area];
    if (want === undefined) continue;
    if (!isStore(want)) {
      errors[area] = CHOOSE_STORE_TEXT;
      continue;
    }
    if (want === "r2" && !r2Ready()) errors[area] = "Cloudflare R2 is not set up yet: add a bucket in Settings → Connected services → Cloudflare R2 first.";
    else if (want === "s3" && !s3Ready()) errors[area] = "Amazon S3 is not set up yet: add a bucket in Settings → Connected services → Interview recordings first.";
    else if (want === "disk") {
      try {
        await checkWritable();
      } catch (e) {
        errors[area] = e instanceof Error ? e.message : "The server folder can't be written.";
      }
    }
    $set[area] = want;
  }
  if (v.dbQuotaMb !== undefined) {
    const n = Number(v.dbQuotaMb);
    if (!Number.isInteger(n) || n < DB_QUOTA_RANGE.min || n > DB_QUOTA_RANGE.max) errors.dbQuotaMb = `Enter whole megabytes from ${DB_QUOTA_RANGE.min} (512 for the free plan).`;
    $set.dbQuotaMb = n;
  }
  if (v.warnPercent !== undefined) {
    const n = Number(v.warnPercent);
    if (!Number.isInteger(n) || n < WARN_RANGE.min || n > WARN_RANGE.max) errors.warnPercent = `Enter a whole percentage from ${WARN_RANGE.min} to ${WARN_RANGE.max}.`;
    $set.warnPercent = n;
  }
  if (Object.keys(errors).length) return errors;
  // Only these fields: the server-disk folder (diskDir / oldDiskDirs) is saved by Change folder.
  await settingsCol().updateOne({ _id: SETTINGS_ID }, { $set }, { upsert: true });
  usageCache = null;
  await loadDoc(true);
  return {};
}

/** Saves the server-disk folder fields (disk-folder.ts). */
export async function saveFolderSettings(diskDir: string, oldDiskDirs: string[], by: string) {
  await settingsCol().updateOne({ _id: SETTINGS_ID }, { $set: { diskDir, oldDiskDirs, updatedAt: new Date(), updatedBy: by } }, { upsert: true });
  await loadDoc(true);
}

export type DbUsage = {
  usedBytes: number;
  quotaBytes: number;
  percent: number;
  /** "cluster": every database in the cluster was added up (Atlas counts them all) */
  scope: "database" | "cluster";
  databases: { name: string; bytes: number }[];
};

let usageCache: { at: number; quotaMb: number; value: DbUsage } | null = null;
const USAGE_TTL = 3 * 60 * 1000;
/** When MongoDB last refused a write because the quota is used up (storage-move.ts). */
let databaseFullAt = 0;
export const markDatabaseFull = () => {
  databaseFullAt = Date.now();
  usageCache = null;
};

/**
 * Space used in MongoDB: data + indexes. Atlas counts every database in the
 * cluster (sample data and other projects too), so all of them are added up
 * when this user may list them. Cached for 3 minutes.
 */
export async function databaseUsage(quotaMb: number, fresh = false): Promise<DbUsage> {
  if (!fresh && usageCache && usageCache.quotaMb === quotaMb && Date.now() - usageCache.at < USAGE_TTL) return usageCache.value;
  const db = getDb();
  const own = await db.stats();
  const ownBytes = (own.dataSize ?? 0) + (own.indexSize ?? 0);
  let databases = [{ name: db.databaseName, bytes: ownBytes }];
  let scope: DbUsage["scope"] = "database";
  try {
    const list = await db.admin().listDatabases({ nameOnly: true });
    const rows = await Promise.all(
      list.databases
        .filter((d) => !["admin", "local", "config"].includes(d.name))
        .map(async (d) => {
          const st = d.name === db.databaseName ? own : await db.client.db(d.name).stats();
          return { name: d.name, bytes: (st.dataSize ?? 0) + (st.indexSize ?? 0) };
        })
    );
    if (rows.length) {
      databases = rows.sort((a, b) => b.bytes - a.bytes);
      scope = rows.length > 1 ? "cluster" : "database";
    }
  } catch {
    // Not allowed to list databases: only this one counts.
  }
  const usedBytes = databases.reduce((n, d) => n + d.bytes, 0);
  const quotaBytes = quotaMb * 1024 * 1024;
  const value: DbUsage = { usedBytes, quotaBytes, percent: Math.round((usedBytes / quotaBytes) * 100), scope, databases };
  usageCache = { at: Date.now(), quotaMb, value };
  return value;
}

/** The server disk that holds the files folder: { total, free, usedBytes, percent }, or null. */
export async function diskUsage() {
  const s = await diskSpace();
  return s && s.total ? { ...s, usedBytes: s.total - s.free, percent: Math.round(((s.total - s.free) / s.total) * 1000) / 10 } : null;
}

/**
 * Résumés (by `resume.storage`, none = MongoDB) and AI interview recordings (chunks in
 * "aiInterviewRecordings", counted per interview and store; "gridfs" = MongoDB).
 */
export async function countsByStore(): Promise<CountsByStore> {
  const db = getDb();
  const [resumes, recordings] = await Promise.all([
    db
      .collection("applications")
      .aggregate<{ _id: string; count: number; bytes: number }>([
        { $match: { "resume.fileId": { $nin: [null, ""] } } },
        { $group: { _id: { $ifNull: ["$resume.storage", "database"] }, count: { $sum: 1 }, bytes: { $sum: { $ifNull: ["$resume.size", 0] } } } },
      ])
      .toArray(),
    db
      .collection("aiInterviewRecordings")
      .aggregate<{ _id: string; count: number; bytes: number }>([
        { $group: { _id: { s: { $cond: [{ $in: [{ $ifNull: ["$storage", "gridfs"] }, ["gridfs", "database"]] }, "database", "$storage"] }, iv: "$interviewId" }, bytes: { $sum: "$size" } } },
        { $group: { _id: "$_id.s", count: { $sum: 1 }, bytes: { $sum: "$bytes" } } },
      ])
      .toArray(),
  ]);
  const shape = (rows: { _id: string; count: number; bytes: number }[]) =>
    Object.fromEntries(STORES.map((s) => [s, { count: rows.find((r) => r._id === s)?.count ?? 0, bytes: rows.find((r) => r._id === s)?.bytes ?? 0 }])) as CountsByStore[FileArea];
  return { resumes: shape(resumes), recordings: shape(recordings) };
}

/** Where new recordings go now (for screens that only show the recordings' place). */
export async function recordingStore(): Promise<StoreId> {
  return (await storeFor("recordings")).storage;
}

/**
 * Every note for the top of the panels (GrowthValley's storageAlert items): the database quota, the
 * server disk while files are kept there, files missing from the disk and the backup reminder.
 */
export async function storageAlertItems(): Promise<AlertItem[]> {
  if (!hasDatabaseUrl()) return [];
  const s = await getStorageSettings();
  const items: AlertItem[] = [];
  const recentlyFull = Date.now() - databaseFullAt < 10 * 60 * 1000;
  const db = await databaseUsage(s.dbQuotaMb).catch(() => null);
  const dbItem = recentlyFull && db ? storageAlert({ ...db, percent: Math.max(db.percent, 100) }, s.warnPercent) : storageAlert(db, s.warnPercent);
  if (dbItem) items.push({ store: "database", ...dbItem });
  const [r, v] = await Promise.all([storeFor("resumes"), storeFor("recordings")]);
  const diskInUse = r.storage === "disk" || v.storage === "disk";
  const disk = await diskSpace();
  const d = diskAlert(disk, s.warnPercent, diskInUse);
  if (d) items.push(d);
  const { fileSafetyAlerts } = await import("@/lib/file-safety");
  items.push(...(await fileSafetyAlerts({ diskInUse }).catch(() => [])));
  return items;
}

/** The "storage" note for the top of the panel (the most severe item), or null (also when the database can't be read). */
export async function panelStorageAlert() {
  if (!hasDatabaseUrl()) return null;
  try {
    const worst = worstAlert(await storageAlertItems());
    return worst ? { level: worst.level, message: worst.message } : null;
  } catch {
    return null;
  }
}
