import { Cloud, Database, HardDrive, Lock, Server, TriangleAlert } from "lucide-react";
import { hasDatabaseUrl } from "@/lib/db/client";
import { canUseArea } from "@/lib/admin-access";
import { FILE_AREAS, STORES, formatBytes, levelOf, type CountsByStore, type FileArea, type FolderStatus, type MoveStatus, type StorageLevel, type StoreId } from "@/lib/storage-shared";
import {
  countsByStore, databaseUsage, diskUsage, getStorageSettings, storageAlertItems, storeFor, storeReady, type DbUsage,
} from "@/lib/storage-usage";
import { integrationKey } from "@/lib/integration-keys";
import { StorageRefresh, StorageSettingsForm } from "./storage-form";
import { StorageCheck } from "./storage-check";
import { DiskFolder, MoveFiles } from "./storage-move";
import type { AdminRole } from "@/lib/admin-auth";

// Settings → File storage (GrowthValley's FileStorageSettings), in Ukvalley's colours: where NEW
// résumés and AI interview recordings are saved (MongoDB Atlas, the server disk, Amazon S3 or
// Cloudflare R2), how full each place is, moving the files already saved, the server-disk folder,
// "Check all files" and "Download a backup". Every file remembers its place, so switching never
// hides older files. The server disk is wiped on Render without a persistent disk (said wherever it
// can be chosen).

const BAR: Record<StorageLevel, string> = { ok: "bg-emerald-500", warning: "bg-amber-500", critical: "bg-red-500", full: "bg-red-600" };
const TEXT: Record<StorageLevel, string> = {
  ok: "text-emerald-700 dark:text-emerald-300",
  warning: "text-amber-700 dark:text-amber-300",
  critical: "text-destructive",
  full: "text-destructive",
};
const card = "rounded-2xl border border-uk-line bg-uk-card p-5";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");

function Meter({ label, percent, detail, level }: { label: string; percent: number; detail: string; level: StorageLevel }) {
  const p = Math.min(100, Math.max(0, percent));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-uk-heading">{label}</span>
        <span className={`font-semibold ${TEXT[level]}`}>{percent}%</span>
      </div>
      <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-uk-surface-3" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
        <div className={`h-full rounded-full ${BAR[level]}`} style={{ width: `${p}%` }} />
      </div>
      <p className="mt-1 text-xs text-uk-muted">{detail}</p>
    </div>
  );
}

export async function StorageSection({ canEdit, me }: { canEdit: boolean; me?: { role: AdminRole; access?: readonly string[] } }) {
  const settings = await getStorageSettings();
  let usage: DbUsage | null = null;
  let counts: CountsByStore | null = null;
  let error = "";
  if (!hasDatabaseUrl()) error = "The database is not configured (MONGODB_URI).";
  else {
    try {
      [usage, counts] = await Promise.all([databaseUsage(settings.dbQuotaMb), countsByStore()]);
    } catch (e) {
      error = e instanceof Error ? e.message : "The database can't be reached.";
    }
  }
  const [disk, items, rStore, vStore] = await Promise.all([diskUsage(), storageAlertItems().catch(() => []), storeFor("resumes"), storeFor("recordings")]);
  let move: MoveStatus | null = null;
  let folder: FolderStatus | null = null;
  if (hasDatabaseUrl()) {
    const [{ moveStatus }, { folderStatus }] = await Promise.all([import("@/lib/storage-move"), import("@/lib/disk-folder")]);
    [move, folder] = await Promise.all([moveStatus().catch(() => null), folderStatus().catch(() => null)]);
  }
  const effective: Record<FileArea, StoreId> = { resumes: rStore.storage, recordings: vStore.storage };
  const ready = Object.fromEntries(STORES.map((s) => [s, storeReady(s)])) as Record<StoreId, boolean>;
  const ours = (s: StoreId) => (counts ? FILE_AREAS.reduce((n, a) => n + counts![a][s].bytes, 0) : 0);
  const s3Bucket = integrationKey("S3_RECORDINGS_BUCKET");
  const r2Bucket = integrationKey("R2_BUCKET");
  const canCheck = !me || canUseArea(me.role, me.access, "applications");

  return (
    <section id="storage" className="mt-12 scroll-mt-24 space-y-5 border-t border-uk-line pt-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-xl font-semibold text-uk-heading">
            <HardDrive className="h-5 w-5 text-uk-blue" /> File storage
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-uk-muted">
            Where new résumés and AI interview recordings are saved: MongoDB Atlas, this server’s disk, Amazon S3 or Cloudflare R2. Default: MongoDB (recordings: as
            chosen under Connected services → Interview recordings). You can switch at any time. Files already saved keep working where they are; the server also
            moves files that are not in the chosen place there by itself every 10 minutes, or you can move them now below.
          </p>
        </div>
        <StorageRefresh />
      </div>

      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">Usage can’t be read: {error}</p>}
      {items.map((a) => (
        <p key={a.store} role="alert" className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${a.level === "warning" ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200" : "border-destructive/30 bg-destructive/10 text-destructive"}`}>
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {a.message}
        </p>
      ))}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className={card}>
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-uk-heading"><Database className="h-4 w-4 text-uk-blue" /> MongoDB Atlas</p>
          {usage ? (
            <>
              <Meter
                label="Database storage"
                percent={usage.percent}
                level={levelOf(usage.percent, settings.warnPercent)}
                detail={`${formatBytes(usage.usedBytes)} of ${formatBytes(usage.quotaBytes)}${usage.scope === "cluster" ? " (whole cluster: every database in it counts)" : ""} · résumés and recordings here: ${formatBytes(ours("database"))}`}
              />
              {usage.scope === "cluster" && (
                <details className="mt-2 text-xs text-uk-muted">
                  <summary className="cursor-pointer">Databases in the cluster</summary>
                  <ul className="mt-1 space-y-0.5">
                    {usage.databases.map((d) => (
                      <li key={d.name} className="flex justify-between gap-2"><span className="truncate font-mono">{d.name}</span><span>{formatBytes(d.bytes)}</span></li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : (
            <p className="text-sm text-uk-muted">Usage can’t be read right now.</p>
          )}
        </div>
        <div className={card}>
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-uk-heading"><HardDrive className="h-4 w-4 text-uk-blue" /> Server disk</p>
          {disk ? (
            <Meter label="Disk space" percent={disk.percent} level={levelOf(disk.percent, settings.warnPercent)} detail={`${formatBytes(disk.free)} free of ${formatBytes(disk.total)} · résumés and recordings here: ${formatBytes(ours("disk"))}`} />
          ) : (
            <p className="text-sm text-uk-muted">Disk size can’t be read on this server.</p>
          )}
          <DiskFolder initial={folder} canEdit={canEdit} />
        </div>
        <div className={card}>
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-uk-heading"><Server className="h-4 w-4 text-uk-blue" /> Amazon S3</p>
          {ready.s3 ? (
            <p className="text-sm text-uk-body">
              <span className="font-medium text-emerald-700 dark:text-emerald-300">Set up</span> · bucket <span className="font-mono">{s3Bucket}</span>
              <span className="mt-1 block text-xs text-uk-muted">No fixed limit (paid per GB). Résumés and recordings here: {formatBytes(ours("s3"))}</span>
            </p>
          ) : (
            <p className="text-sm text-uk-muted">Not set up. Add a bucket under <a href="#integration-recordings" className="underline">Connected services → Interview recordings</a> to use it.</p>
          )}
        </div>
        <div className={card}>
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-uk-heading"><Cloud className="h-4 w-4 text-uk-blue" /> Cloudflare R2</p>
          {ready.r2 ? (
            <p className="text-sm text-uk-body">
              <span className="font-medium text-emerald-700 dark:text-emerald-300">Set up</span>{r2Bucket ? <> · bucket <span className="font-mono">{r2Bucket}</span></> : null}
              <span className="mt-1 block text-xs text-uk-muted">No fixed limit (paid per GB). Résumés and recordings here: {formatBytes(ours("r2"))}</span>
            </p>
          ) : (
            <p className="text-sm text-uk-muted">Not set up. Add a bucket under <a href="#integration-r2" className="underline">Connected services → Cloudflare R2</a> to use it.</p>
          )}
        </div>
      </div>

      {!canEdit && (
        <p className="flex items-center gap-2 rounded-lg bg-uk-surface-2 px-4 py-3 text-sm text-uk-body">
          <Lock className="h-4 w-4" /> Only admins can change where files are saved.
        </p>
      )}
      <StorageSettingsForm
        initial={{ resumes: settings.resumes ?? effective.resumes, recordings: settings.recordings ?? effective.recordings, dbQuotaMb: String(settings.dbQuotaMb), warnPercent: String(settings.warnPercent) }}
        canEdit={canEdit}
        counts={counts}
        ready={ready}
        fallback={{ resumes: !!rStore.fallback, recordings: !!vStore.fallback }}
        changed={settings.updatedAt ? `Last changed ${when(settings.updatedAt)}${settings.updatedBy ? ` by ${settings.updatedBy}` : ""}` : ""}
      />

      <MoveFiles initial={move} counts={counts} effective={effective} canEdit={canEdit} />

      {canCheck && <StorageCheck backup={canEdit} />}
    </section>
  );
}
