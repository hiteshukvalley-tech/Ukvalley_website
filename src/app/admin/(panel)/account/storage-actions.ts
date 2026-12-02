"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys, canUseArea } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import type { BackupPlan, FolderStatus, MoveStatus } from "@/lib/storage-shared";
import { databaseUsage, getStorageSettings, saveStorageSettings } from "@/lib/storage-usage";

// Settings → File storage (GrowthValley's /account/storage routes): where new files go, moving
// files, the server-disk folder, "Check all files" and "Download a backup".

export type StorageResult = { ok: boolean; message: string; errors?: Record<string, string> };
const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

async function editor() {
  const me = await requireAdmin();
  if (!canManageKeys(me.role, me.access)) return { me, refused: "Only admins can change the file storage settings." };
  if (!hasDatabaseUrl()) return { me, refused: "The database is not configured (MONGODB_URI)." };
  return { me, refused: "" };
}

/** Where new résumés and recordings go, and the warning settings. Admins and HR staff. */
export async function saveStorageSettingsAction(input: { resumes?: string; recordings?: string; dbQuotaMb: string; warnPercent: string }): Promise<StorageResult> {
  const { me, refused } = await editor();
  if (refused) return { ok: false, message: refused };
  try {
    const errors = await saveStorageSettings(
      { ...(input.resumes ? { resumes: input.resumes } : {}), ...(input.recordings ? { recordings: input.recordings } : {}), dbQuotaMb: Number(input.dbQuotaMb), warnPercent: Number(input.warnPercent) },
      me.email
    );
    if (Object.keys(errors).length) return { ok: false, message: Object.values(errors)[0], errors };
  } catch (e) {
    return { ok: false, message: `Could not save: ${msg(e, "database error")}` };
  }
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Saved." };
}

/** Reads the storage figures again now (the Refresh button). */
export async function refreshStorageAction(): Promise<StorageResult> {
  const { refused } = await editor();
  if (refused) return { ok: false, message: refused };
  try {
    await databaseUsage((await getStorageSettings()).dbQuotaMb, true);
  } catch {
    return { ok: false, message: "Couldn’t refresh the storage figures. Check the connection and try again." };
  }
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Storage figures updated." };
}

// ---------- Move existing files ----------

export async function startMoveAction(area: string, to: string): Promise<{ ok: true; message: string; move: MoveStatus } | { ok: false; message: string }> {
  const { me, refused } = await editor();
  if (refused) return { ok: false, message: refused };
  try {
    const { startMove } = await import("@/lib/storage-move");
    const move = await startMove(area, to, me.email);
    const { queueMove } = await import("@/lib/file-jobs");
    await queueMove();
    return { ok: true, message: "Moving files in the background. This page shows the progress.", move };
  } catch (e) {
    return { ok: false, message: msg(e, "The move could not start.") };
  }
}

export async function moveStatusAction(): Promise<MoveStatus | null> {
  // File storage is admin-only (QA #46): the status names folders and buckets.
  const me = await requireAdmin();
  if (!canManageKeys(me.role, me.access)) return null;
  const { moveStatus } = await import("@/lib/storage-move");
  return moveStatus().catch(() => null);
}

// ---------- Server-disk folder ----------

export async function changeFolderAction(folder: string): Promise<{ ok: true; message: string; status: FolderStatus } | { ok: false; message: string }> {
  const { me, refused } = await editor();
  if (refused) return { ok: false, message: refused };
  try {
    const { changeFolder } = await import("@/lib/disk-folder");
    const status = await changeFolder(folder, me.email);
    const { queueFolderCopy } = await import("@/lib/file-jobs");
    await queueFolderCopy();
    revalidatePath("/admin/account");
    return { ok: true, message: "Folder changed. New files go there now; the files already saved are being copied over.", status };
  } catch (e) {
    return { ok: false, message: msg(e, "The folder could not be changed.") };
  }
}

export async function copyAgainAction(): Promise<{ ok: true; message: string; status: FolderStatus } | { ok: false; message: string }> {
  const { me, refused } = await editor();
  if (refused) return { ok: false, message: refused };
  try {
    const { copyAgain } = await import("@/lib/disk-folder");
    const status = await copyAgain(me.email);
    const { queueFolderCopy } = await import("@/lib/file-jobs");
    await queueFolderCopy();
    return { ok: true, message: "Copying the files of the earlier folder again.", status };
  } catch (e) {
    return { ok: false, message: msg(e, "The copy could not start.") };
  }
}

export async function folderStatusAction(): Promise<FolderStatus | null> {
  // The status holds the server's folder path: admins only (QA #46, #49).
  const me = await requireAdmin();
  if (!canManageKeys(me.role, me.access)) return null;
  const { folderStatus } = await import("@/lib/disk-folder");
  return folderStatus().catch(() => null);
}

// ---------- Check all files and backups ----------

/** "Check all files": is every résumé and AI interview recording really stored? Read-only. */
export async function checkFilesAction(): Promise<{ ok: true; result: import("@/lib/file-check").FileCheckResult } | { ok: false; message: string }> {
  const me = await requireAdmin();
  // The report lists applicants' names: Job applications access is needed.
  if (!canUseArea(me.role, me.access, "applications") || !canManageKeys(me.role, me.access)) return { ok: false, message: "Only admins can check the files." };
  try {
    const { checkFiles } = await import("@/lib/file-check");
    return { ok: true, result: await checkFiles() };
  } catch (e) {
    return { ok: false, message: `Could not check the files: ${msg(e, "database error")}` };
  }
}

/** What a backup would hold (counts and size). */
export async function backupPlanAction(kind: string, from = "", to = ""): Promise<{ ok: true; plan: BackupPlan } | { ok: false; message: string }> {
  const me = await requireAdmin();
  if (!canUseArea(me.role, me.access, "applications") || !canManageKeys(me.role, me.access)) return { ok: false, message: "Only admins can download backups." };
  try {
    const { backupPlan } = await import("@/lib/file-backup");
    return { ok: true, plan: await backupPlan(kind, { from, to }, { id: me.id, role: me.role }) };
  } catch (e) {
    return { ok: false, message: msg(e, "Couldn’t count the files.") };
  }
}

/** A download link valid for 15 minutes (the browser saves the zip itself). */
export async function backupLinkAction(kind: string, from = "", to = ""): Promise<{ ok: true; plan: BackupPlan; url: string } | { ok: false; message: string; errors?: Record<string, string> }> {
  const me = await requireAdmin();
  if (!canUseArea(me.role, me.access, "applications") || !canManageKeys(me.role, me.access)) return { ok: false, message: "Only admins can download backups." };
  try {
    const { backupLink } = await import("@/lib/file-backup");
    const r = await backupLink(kind, { from, to }, { id: me.id, role: me.role });
    return { ok: true, plan: r, url: r.url };
  } catch (e) {
    return { ok: false, message: msg(e, "The backup could not start."), errors: (e as { errors?: Record<string, string> }).errors };
  }
}
