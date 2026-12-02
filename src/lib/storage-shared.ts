// Settings → File storage (GrowthValley's FileStorageSettings): how full the
// database is, where résumés and recordings are, and the "storage almost full"
// note. Client-safe: the page, the panel note and the tests read it.

export const DEFAULT_DB_QUOTA_MB = 512; // MongoDB Atlas free plan
export const DEFAULT_WARN_PERCENT = 80;
export const DB_QUOTA_RANGE = { min: 100, max: 4_194_304 } as const; // MB (100 MB … 4 TB)
export const WARN_RANGE = { min: 50, max: 95 } as const;

export type StorageLevel = "ok" | "warning" | "critical" | "full";

/** ok below the warning level, warning from it, critical from 90 % (or the warning level when higher), full from 98 %. */
export function levelOf(percent: number, warn: number): StorageLevel {
  if (percent >= 98) return "full";
  if (percent >= Math.max(warn, 90)) return "critical";
  if (percent >= warn) return "warning";
  return "ok";
}

/** 1.2 GB, 340 MB, 12 KB, 0 MB. */
export function formatBytes(b: number): string {
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(1)} GB`;
  if (b >= 1048576) return `${Math.round(b / 1048576)} MB`;
  if (b > 0) return `${Math.max(1, Math.round(b / 1024))} KB`;
  return "0 MB";
}

export type StorageSettings = { dbQuotaMb: number; warnPercent: number };

/** Field errors for the warning settings; empty when fine. */
export function storageSettingsErrors(v: { dbQuotaMb: unknown; warnPercent: unknown }): Record<string, string> {
  const e: Record<string, string> = {};
  const q = Number(v.dbQuotaMb);
  const w = Number(v.warnPercent);
  if (!Number.isInteger(q) || q < DB_QUOTA_RANGE.min || q > DB_QUOTA_RANGE.max) e.dbQuotaMb = `Enter whole megabytes from ${DB_QUOTA_RANGE.min} (512 for the free plan).`;
  if (!Number.isInteger(w) || w < WARN_RANGE.min || w > WARN_RANGE.max) e.warnPercent = `Enter a whole percentage from ${WARN_RANGE.min} to ${WARN_RANGE.max}.`;
  return e;
}

/** The note at the top of the panel, or null when the database is below the warning level. */
export function storageAlert(usage: { percent: number; usedBytes: number; quotaBytes: number } | null, warn: number): { level: Exclude<StorageLevel, "ok">; message: string } | null {
  if (!usage) return null;
  const level = levelOf(usage.percent, warn);
  if (level === "ok") return null;
  const used = `${formatBytes(usage.usedBytes)} of ${formatBytes(usage.quotaBytes)} (${usage.percent}%)`;
  if (level === "full") return { level, message: `The database is full: ${used}. New applications, résumés and recordings can't be saved. Move résumés and recordings to Cloudflare R2 or Amazon S3 (Settings → File storage), or upgrade the MongoDB Atlas plan.` };
  if (level === "critical") return { level, message: `The database is almost full: ${used}. Free space (old recordings, rejected applications) or upgrade the MongoDB Atlas plan soon.` };
  return { level, message: `The database is filling up: ${used}. Plan to free space or move résumés and recordings to Cloudflare R2 or Amazon S3 (Settings → File storage).` };
}

// ---------- Where files are saved (GrowthValley's STORES) ----------

/**
 * The places a private file (résumé, AI interview recording chunk) can be kept:
 *   database  MongoDB GridFS (counts towards the database quota)
 *   disk      this server's own disk (FILES_DIR / the folder chosen in the panel). On Render the disk
 *             is replaced on every deploy and restart, so files there are LOST unless a persistent
 *             disk is attached: use it only on a host with a permanent disk.
 *   s3        a private Amazon S3 bucket (Connected services → Interview recordings)
 *   r2        a private Cloudflare R2 bucket, or any S3-compatible store (Connected services → Cloudflare R2)
 */
export const STORES = ["database", "disk", "s3", "r2"] as const;
export type StoreId = (typeof STORES)[number];
export const isStore = (v: unknown): v is StoreId => typeof v === "string" && (STORES as readonly string[]).includes(v);

export const FILE_AREAS = ["resumes", "recordings"] as const;
export type FileArea = (typeof FILE_AREAS)[number];

export const STORE_LABELS: Record<StoreId, string> = {
  database: "MongoDB Atlas (database)",
  disk: "Server disk",
  s3: "Amazon S3",
  r2: "Cloudflare R2",
};

export const STORE_ABOUT: Record<StoreId, string> = {
  database: "Inside MongoDB Atlas, with the rest of the data. Simple, but the free plan holds only 512 MB in total: when it is full, nothing at all can be saved.",
  disk: "On this server’s own disk (FILES_DIR). Fast and free, but on Render the disk is wiped on every deploy and restart unless a persistent disk is attached: files would be lost. Back the folder up.",
  s3: "A private Amazon S3 bucket. Set up under Connected services → Interview recordings.",
  r2: "A private Cloudflare R2 bucket. Best for many or large files (recordings are about 100 MB each); set up under Connected services → Cloudflare R2.",
};

/** The note shown wherever the server disk can be chosen. */
export const DISK_WIPE_NOTE =
  "Careful: on hosts like Render the server disk is wiped on every deploy and restart (unless a persistent disk is attached and FILES_DIR points into it). Files kept only there would be lost.";

export const AREA_INFO: Record<FileArea, { title: string; unit: string }> = {
  resumes: { title: "Résumés", unit: "résumé(s)" },
  recordings: { title: "AI interview recordings", unit: "recording(s)" },
};

export const CHOOSE_STORE_TEXT = "Choose MongoDB Atlas, Server disk, Amazon S3 or Cloudflare R2.";

/** Recording chunks store "gridfs" for the database (older name). */
export const chunkStoreOf = (s: string | undefined | null): StoreId => (s === "gridfs" || !s ? "database" : isStore(s) ? s : "database");

export type StoreCount = { count: number; bytes: number };
export type CountsByStore = Record<FileArea, Record<StoreId, StoreCount>>;

/** Files of an area that are not yet where new files go. */
export const filesElsewhere = (counts: CountsByStore, area: FileArea, to: StoreId) =>
  STORES.filter((s) => s !== to).reduce((n, s) => n + counts[area][s].count, 0);

/** One note at the top of the panels (GrowthValley's storageAlert items). */
export type AlertItem = { store: "database" | "disk" | "files" | "backup"; level: Exclude<StorageLevel, "ok">; message: string };
const RANK: Record<StorageLevel, number> = { ok: 0, warning: 1, critical: 2, full: 3 };
/** The most severe item (the panel shows one note), or null. */
export const worstAlert = (items: AlertItem[]): AlertItem | null => items.reduce<AlertItem | null>((w, i) => (!w || RANK[i.level] > RANK[w.level] ? i : w), null);

/** GrowthValley's server-disk note: from the warning level, while files are (or will be) kept there. */
export function diskAlert(disk: { total: number; free: number } | null, warn: number, diskInUse: boolean): AlertItem | null {
  if (!disk || !diskInUse || !disk.total) return null;
  const percent = Math.round(((disk.total - disk.free) / disk.total) * 1000) / 10;
  const level = levelOf(percent, warn);
  if (level === "ok") return null;
  return {
    store: "disk",
    level,
    message: `The server disk is ${percent}% full (${formatBytes(disk.free)} free of ${formatBytes(disk.total)}). Résumés and recordings are saved there: free space on the server, or switch to Cloudflare R2 (Settings → File storage).`,
  };
}

// ---------- Backups (GrowthValley's FileCheck "Download a backup") ----------

export const BACKUP_KINDS = ["resumes", "recordings", "data", "all"] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];
export const isBackupKind = (v: unknown): v is BackupKind => typeof v === "string" && (BACKUP_KINDS as readonly string[]).includes(v);
/** The whole database: admins with full access only. */
export const FULL_ONLY_KINDS: readonly BackupKind[] = ["data", "all"];
export const BACKUP_LABEL: Record<BackupKind, string> = { resumes: "resumes", recordings: "interview recordings", data: "database records", all: "full backup" };
export const BACKUP_DAYS = 7;
export const BACKUP_LINK_MINUTES = 15;

export type BackupPlan = {
  kind: BackupKind;
  from: string | null;
  to: string | null;
  files: number;
  bytes: number;
  tooLarge: boolean;
  canDownload: boolean;
  resumes?: number;
  recordings?: number;
  records?: number;
  tables?: number;
  filesOnLive?: boolean;
  filesOnLiveMessage?: string;
};

/** A real "YYYY-MM-DD" day (not 2026-02-31). */
export const realDay = (d: unknown): d is string =>
  typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** Field errors of a backup date range; empty when fine. */
export function backupRangeErrors(from?: string, to?: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (from && !realDay(from)) e.from = "Choose a valid start date.";
  if (to && !realDay(to)) e.to = "Choose a valid end date.";
  if (!e.from && !e.to && from && to && to < from) e.to = "The end date must be on or after the start date.";
  return e;
}

/** createdAt filter from "YYYY-MM-DD" days (India time), both optional. */
export function dayRange({ from, to }: { from?: string; to?: string } = {}): { createdAt?: { $gte?: Date; $lte?: Date } } {
  const range: { $gte?: Date; $lte?: Date } = {};
  if (realDay(from)) range.$gte = new Date(`${from}T00:00:00+05:30`);
  if (realDay(to)) range.$lte = new Date(`${to}T23:59:59.999+05:30`);
  return Object.keys(range).length ? { createdAt: range } : {};
}

/** "12 resumes, 30 recording parts and 2,345 records, about 1.6 GB" for the full backup. */
export const fullBackupSummary = (p: Pick<BackupPlan, "resumes" | "recordings" | "records" | "tables" | "bytes">) =>
  `${p.resumes} resume${p.resumes === 1 ? "" : "s"}, ${p.recordings} recording part${p.recordings === 1 ? "" : "s"} and ${Number(p.records).toLocaleString("en-IN")} database records (${p.tables} tables), about ${formatBytes(p.bytes)}.`;

/** File / folder name text that can't break a zip path or a header. */
export const safeName = (s: unknown, max = 60) =>
  String(s ?? "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max) || "file";

/** Text that Excel would run as a formula (=, +, -, @, tab, CR at the start) is kept as plain text. */
export const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
export const csvText = (rows: unknown[][]) => String.fromCharCode(0xfeff) + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");

// ---------- Moving files (GrowthValley's storageMoveService) ----------

export type MoveCounter = { total: number; done: number; moved: number; already: number; missing: number; failed: number; missingPieces?: number };
export type MoveStatus = {
  running: boolean;
  area: FileArea | "all";
  to: StoreId;
  toLabel: string;
  resumes: MoveCounter;
  recordings: MoveCounter;
  bytes: number;
  errors: string[];
  startedAt: string;
  finishedAt: string | null;
  by: string;
};

/** The disk folder copy job (Change folder). */
export type FolderCopy = {
  running: boolean;
  from: string[];
  to: string;
  total: number;
  done: number;
  copied: number;
  already: number;
  failed: number;
  bytes: number;
  errors: string[];
  startedAt: string;
  finishedAt: string | null;
  by: string;
};
export type FolderStatus = { folder: string; source: "panel" | "env" | "default"; serverDefault: string; previous: string[]; copy: FolderCopy | null };
export const FOLDER_SOURCE: Record<FolderStatus["source"], string> = {
  panel: "chosen here in the panel",
  env: "FILES_DIR in the server settings",
  default: "the server’s default folder",
};
