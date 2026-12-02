"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys } from "@/lib/admin-access";
import { isSetGroup, setLabelError, type SetGroup } from "@/lib/integration-keys-sets-shared";
import { SetError, activateSet, addSet, editSet, removeSet, testSavedSet, testSetForm } from "@/lib/integration-keys-sets";
import { calendarStatus, disconnect } from "@/lib/ai-interview/google-calendar";
import { ensureGoogleClient, googleClientId } from "@/lib/round2/google";

// Settings → Connected services: Add / Edit / Use this / Test / Remove a saved
// set of keys (GrowthValley's /account/integrations/:group/sets routes).
// Admins only (canManageKeys).

export type SetResult = {
  ok: boolean;
  message: string;
  errors?: Record<string, string>;
  /** the connection test failed: the form offers "Save anyway" */
  canSaveAnyway?: boolean;
};

const LOCKED = "Only admins can change these keys.";

async function editor() {
  const me = await requireAdmin();
  return canManageKeys(me.role, me.access) ? me : null;
}

function refresh() {
  revalidatePath("/admin/account");
  revalidatePath("/admin/settings");
  revalidatePath("/admin/settings/api-keys");
  revalidatePath("/admin/ai-interviews/settings");
}

const fail = (e: unknown, saving = false): SetResult => {
  if (e instanceof SetError) return { ok: false, message: e.message, errors: e.errors, canSaveAnyway: saving && e.canSaveAnyway };
  return { ok: false, message: e instanceof Error ? e.message : "Something went wrong. Please try again.", canSaveAnyway: saving };
};

/** Runs a change; a different Google client ID can't use the calendar connected with the old one. */
async function change(group: SetGroup, fn: () => Promise<string>, saving = false): Promise<SetResult> {
  // The client in use: Round 2 Booking settings' own client first, else this one (round2/google.ts).
  // With a Booking-settings client in use, a change here doesn't touch the connection.
  if (group === "google") await ensureGoogleClient(true);
  const googleBefore = googleClientId();
  let message: string;
  try {
    message = await fn();
  } catch (e) {
    return fail(e, saving);
  }
  if (group === "google" && googleClientId() !== googleBefore && (await calendarStatus().catch(() => ({ connected: false }))).connected) {
    await disconnect().catch(() => {});
    message += " Google Calendar was disconnected because the client ID changed: connect it again in AI interviews → Settings.";
  }
  refresh();
  return { ok: true, message };
}

const values = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export async function addSetAction(group: string, input: { label: string; values: Record<string, string>; activate?: boolean; saveAnyway?: boolean }): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  const labelErr = setLabelError(String(input?.label ?? ""));
  if (labelErr) return { ok: false, message: labelErr, errors: { label: labelErr } };
  return change(group, () => addSet(group, { label: String(input.label), values: values(input.values), activate: !!input.activate, saveAnyway: !!input.saveAnyway }, me.email), true);
}

export async function editSetAction(group: string, id: string, input: { label: string; values?: Record<string, string>; saveAnyway?: boolean }): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  const labelErr = setLabelError(String(input?.label ?? ""));
  if (labelErr) return { ok: false, message: labelErr, errors: { label: labelErr } };
  return change(group, () => editSet(group, String(id), { label: String(input.label), values: input.values ? values(input.values) : undefined, saveAnyway: !!input.saveAnyway }, me.email), !!input.values);
}

export async function activateSetAction(group: string, id: string): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  return change(group, () => activateSet(group, String(id), me.email));
}

export async function removeSetAction(group: string, id: string): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  return change(group, () => removeSet(group, String(id), me.email));
}

/** Test of a saved set: the result is kept on it. */
export async function testSavedSetAction(group: string, id: string): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  try {
    const message = await testSavedSet(group, String(id));
    refresh();
    return { ok: true, message };
  } catch (e) {
    refresh();
    return fail(e);
  }
}

/** Test of the values typed in the form (nothing is saved). */
export async function testSetFormAction(group: string, form: Record<string, string>, id?: string): Promise<SetResult> {
  const me = await editor();
  if (!me) return { ok: false, message: LOCKED };
  if (!isSetGroup(group)) return { ok: false, message: "Unknown service." };
  try {
    return { ok: true, message: await testSetForm(group, values(form), id ? String(id) : undefined) };
  } catch (e) {
    return fail(e);
  }
}
