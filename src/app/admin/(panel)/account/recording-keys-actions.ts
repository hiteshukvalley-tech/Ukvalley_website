"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import type { RecordingKeysView } from "@/lib/recording-keys";

// Settings → Recording encryption keys (GrowthValley's /account/integrations/recording-keys).

type Result = { ok: true; message: string; view: RecordingKeysView } | { ok: false; message: string };

async function allowed() {
  const me = await requireAdmin();
  if (!canManageKeys(me.role, me.access)) return { me, refused: "Only admins can change the recording keys." };
  if (!hasDatabaseUrl()) return { me, refused: "The database is not configured (MONGODB_URI)." };
  return { me, refused: "" };
}

export async function addRecordingKeyAction(secret: string): Promise<Result> {
  const { me, refused } = await allowed();
  if (refused) return { ok: false, message: refused };
  try {
    const { addRecordingKey, recordingKeysView } = await import("@/lib/recording-keys");
    await addRecordingKey(String(secret ?? ""), me.email);
    revalidatePath("/admin/account");
    return { ok: true, message: "New recording key added. New recordings use it; older recordings keep playing with their own key.", view: await recordingKeysView() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "The key could not be added." };
  }
}

export async function removeRecordingKeyAction(id: string): Promise<Result> {
  const { me, refused } = await allowed();
  if (refused) return { ok: false, message: refused };
  try {
    const { removeRecordingKey, recordingKeysView } = await import("@/lib/recording-keys");
    await removeRecordingKey(String(id), me.email);
    revalidatePath("/admin/account");
    return { ok: true, message: "Recording key removed.", view: await recordingKeysView() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "The key could not be removed." };
  }
}
