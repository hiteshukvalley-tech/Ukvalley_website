"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys, canUseArea } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import type { CleanupPreview, CleanupView } from "@/lib/file-cleanup-shared";

// Settings → Automatic file clean-up (GrowthValley's /account/cleanup routes). Only admins
// (with Job applications access) see and change it.

type Fail = { ok: false; message: string; errors?: Record<string, string> };

async function allowed() {
  const me = await requireAdmin();
  if (!canManageKeys(me.role, me.access) || !canUseArea(me.role, me.access, "applications")) return { me, refused: "Only admins can change the automatic file clean-up." };
  if (!hasDatabaseUrl()) return { me, refused: "The database is not configured (MONGODB_URI)." };
  return { me, refused: "" };
}
const failOf = (e: unknown, fallback: string): Fail => ({ ok: false, message: e instanceof Error ? e.message : fallback, errors: (e as { errors?: Record<string, string> }).errors });

export async function saveCleanupAction(input: { enabled: boolean; rules: unknown[] }): Promise<{ ok: true; message: string; view: CleanupView } | Fail> {
  const { me, refused } = await allowed();
  if (refused) return { ok: false, message: refused };
  try {
    const { saveCleanupSettings } = await import("@/lib/file-cleanup");
    const view = await saveCleanupSettings(input, me.email);
    revalidatePath("/admin/account");
    return { ok: true, message: "Saved.", view };
  } catch (e) {
    return failOf(e, "Could not save the rules.");
  }
}

export async function previewCleanupAction(rules: unknown[]): Promise<{ ok: true; preview: CleanupPreview } | Fail> {
  const { refused } = await allowed();
  if (refused) return { ok: false, message: refused };
  try {
    const { previewCleanup } = await import("@/lib/file-cleanup");
    return { ok: true, preview: await previewCleanup(rules) };
  } catch (e) {
    return failOf(e, "Couldn’t check the rules.");
  }
}

export async function runCleanupAction(): Promise<{ ok: true; message: string; view: CleanupView } | Fail> {
  const { me, refused } = await allowed();
  if (refused) return { ok: false, message: refused };
  try {
    const { cleanupView, runCleanup } = await import("@/lib/file-cleanup");
    const r = await runCleanup({ by: me.email });
    revalidatePath("/admin", "layout");
    return {
      ok: true,
      message: `Clean-up done: ${r.resumes} resume(s) and the recordings of ${r.recordings} interview(s) deleted${r.errors.length ? `; ${r.errors.length} problem(s)` : ""}.`,
      view: await cleanupView(),
    };
  } catch (e) {
    return failOf(e, "The clean-up could not run.");
  }
}
