"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import type { FieldErrors, Round2Settings } from "@/lib/round2/shared";
import { cleanCalendarId, cleanGoogleClient, googleClientView, saveCalendarId, saveGoogleClient } from "@/lib/round2/google";
import { calendarStatus, disconnect as disconnectGoogleCalendar } from "@/lib/ai-interview/google-calendar";
import {
  Round2Error, availabilityConflicts, bookingCandidates, cancelByHr, inviteApplication, inviteMany, previewSlots, reopenByHr, saveSettings, testGoogleMeet,
  type CandidateRow, type Conflict,
} from "@/lib/round2/service";

// Server actions for Admin → Round 2 bookings and Round 2 booking settings.
// Every action checks the "applications" section (Job applications: it holds
// /admin/bookings and /admin/booking-settings), so a team member without it
// can't call them directly.

const AREA = "applications";

export type Result<T = undefined> = { ok: true; message: string; data?: T } | { ok: false; message: string; errors?: FieldErrors };

const NO_DB = { ok: false as const, message: "The database is not configured (MONGODB_URI)." };
const fail = (e: unknown): { ok: false; message: string; errors?: FieldErrors } => {
  if (e instanceof Round2Error) return { ok: false, message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
  console.error("[round2] action failed:", e);
  return { ok: false, message: e instanceof Error && e.constructor === Error ? e.message : "Something went wrong. Try again, or reload the page." };
};

function refresh(applicationId?: string) {
  revalidatePath("/admin/bookings");
  revalidatePath("/admin/booking-settings");
  revalidatePath("/admin/interviews");
  revalidatePath("/admin");
  if (applicationId) revalidatePath(`/admin/applications/${applicationId}`);
}

// Booking links sent per admin per hour (in memory, per server), as GrowthValley's 600 an hour.
const SEND_LIMIT = 600;
const sent = new Map<string, number[]>();
function takeSendSlots(userId: string, n: number): boolean {
  const now = Date.now();
  const recent = (sent.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length + n > SEND_LIMIT) return false;
  for (let i = 0; i < n; i++) recent.push(now);
  sent.set(userId, recent);
  return true;
}
const TOO_MANY = "Too many booking links sent. Please wait a while.";

/** Candidates for "Send booking links", filtered by job, status and AI score. */
export async function listCandidatesAction(q: { job?: string; minScore?: string; statuses?: string[]; notInvited?: boolean }): Promise<Result<CandidateRow[]>> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const data = await bookingCandidates({
      job: String(q.job ?? "").slice(0, 100),
      minScore: String(q.minScore ?? "").slice(0, 3),
      statuses: Array.isArray(q.statuses) ? q.statuses.map(String).slice(0, 10) : [],
      notInvited: !!q.notInvited,
    });
    return { ok: true, message: "", data };
  } catch (e) {
    return fail(e);
  }
}

/** Sends booking links to many applications (up to 200 at a time). */
export async function inviteManyAction(applicationIds: string[]): Promise<Result<{ sent: number; failed: number; firstError?: string }>> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const ids = Array.isArray(applicationIds) ? [...new Set(applicationIds.map(String))] : [];
  if (!ids.length) return { ok: false, message: "Choose at least one candidate." };
  if (ids.length > 200) return { ok: false, message: "Send up to 200 links at a time." };
  if (!takeSendSlots(me.id, ids.length)) return { ok: false, message: TOO_MANY };
  await ensureIntegrationKeys();
  try {
    const r = await inviteMany(ids, me.email);
    refresh();
    const firstError = r.results.find((x) => !x.ok)?.error;
    const message = `${r.sent} booking link${r.sent === 1 ? "" : "s"} sent${r.failed ? `, ${r.failed} not sent: ${firstError}` : ""}`;
    return r.sent ? { ok: true, message, data: { sent: r.sent, failed: r.failed, firstError } } : { ok: false, message };
  } catch (e) {
    return fail(e);
  }
}

/** Sends (or sends again) the booking link of one application. */
export async function inviteOneAction(applicationId: string): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  if (!takeSendSlots(me.id, 1)) return { ok: false, message: TOO_MANY };
  await ensureIntegrationKeys();
  try {
    const r = await inviteApplication(String(applicationId), me.email);
    refresh(String(applicationId));
    // GrowthValley's answer: the link exists either way; a failed email is shown as an error toast.
    return r.email === "sent" ? { ok: true, message: "Booking link sent" } : { ok: false, message: "Booking link created, but the email could not be sent" };
  } catch (e) {
    return fail(e);
  }
}

/** HR cancels a booking (and its interview), or a link not booked yet. */
export async function cancelBookingAction(id: string, reason: string, notify: boolean): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  await ensureIntegrationKeys();
  try {
    const r = await cancelByHr(String(id), { reason: String(reason ?? "").slice(0, 300), notify: !!notify }, me.email);
    refresh(r.booking?.applicationId);
    return { ok: true, message: r.booking?.bookedAt ? "Booking and interview cancelled" : "Link cancelled" };
  } catch (e) {
    return fail(e);
  }
}

/** A booked candidate chooses a new time (settings page conflicts). */
export async function reopenBookingAction(id: string, reason: string): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  await ensureIntegrationKeys();
  try {
    const r = await reopenByHr(String(id), { reason: String(reason ?? "").slice(0, 300) }, me.email);
    refresh(r.booking?.applicationId);
    return r.email === "sent"
      ? { ok: true, message: "The candidate was emailed to choose a new time" }
      : { ok: false, message: "The time was freed, but the email could not be sent: send the link again from the application page" };
  } catch (e) {
    return fail(e);
  }
}

/** Saves Round 2 booking settings. Field errors come back keyed by field path. */
export async function saveSettingsAction(body: unknown): Promise<Result<{ conflicts: Conflict[]; settings: Round2Settings; by: string }>> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const r = await saveSettings(body, me.email);
    refresh();
    const n = r.conflicts.length;
    return {
      ok: true,
      message: n ? `Saved. ${n} booked interview${n === 1 ? " no longer fits" : "s no longer fit"} the new availability: see the list at the top.` : "Round 2 booking settings saved",
      data: { conflicts: r.conflicts, settings: r.settings, by: me.email },
    };
  } catch (e) {
    return fail(e);
  }
}

export async function conflictsAction(): Promise<Result<Conflict[]>> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    return { ok: true, message: "", data: await availabilityConflicts() };
  } catch (e) {
    return fail(e);
  }
}

export async function previewAction(job: string): Promise<Result<Awaited<ReturnType<typeof previewSlots>>>> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    return { ok: true, message: "", data: await previewSlots(String(job ?? "").slice(0, 100)) };
  } catch (e) {
    return fail(e);
  }
}

/** Creates a test event with a Google Meet link and deletes it again. */
/** Booking settings → Google Meet: saves the Calendar ID (shared with AI interviews' Google connection). */
export async function saveGoogleCalendarAction(calendarId: string): Promise<Result<{ calendarId: string }>> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const c = cleanCalendarId(calendarId);
  if (c.error) return { ok: false, message: "Please check the highlighted fields.", errors: { calendarId: c.error } };
  try {
    await saveCalendarId(c.value, me.email);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/admin/booking-settings");
  return { ok: true, message: "Calendar ID saved.", data: { calendarId: c.value } };
}

/**
 * Booking settings → Google Meet: saves the OAuth client ID, secret and Calendar ID together
 * (GrowthValley's "Save client"). An empty client ID and secret go back to Site settings → API keys.
 * A different client can't use the connection made with the old one, so it is disconnected.
 */
export async function saveGoogleClientAction(body: { clientId?: string; clientSecret?: string; calendarId?: string }): Promise<Result<{ calendarId: string }>> {
  const me = await requireAdmin(AREA);
  // The OAuth client secret is a company key: admins only (QA #46), not every HR user.
  if (!canManageKeys(me.role, me.access)) return { ok: false, message: "Only admins can change the Google client ID and secret." };
  if (!hasDatabaseUrl()) return NO_DB;
  await ensureIntegrationKeys();
  try {
    const saved = await googleClientView();
    const { value, errors } = cleanGoogleClient(body ?? {}, saved.hasSecret);
    const cal = cleanCalendarId(body?.calendarId);
    if (cal.error) errors.calendarId = cal.error;
    if (Object.keys(errors).length) return { ok: false, message: "Validation failed", errors };
    const { idChanged } = await saveGoogleClient(value, me.email);
    await saveCalendarId(cal.value, me.email);
    let note = "";
    if (idChanged && (await calendarStatus().catch(() => ({ connected: false }))).connected) {
      await disconnectGoogleCalendar();
      note = " Google was disconnected because the client changed: press Connect Google again.";
    }
    revalidatePath("/admin/booking-settings");
    revalidatePath("/admin/ai-interviews/settings");
    return { ok: true, message: `${value.clear ? "Google client removed: the keys in Site settings → API keys are used." : "Google client saved"}${note}`, data: { calendarId: cal.value } };
  } catch (e) {
    return fail(e);
  }
}

export async function testGoogleAction(): Promise<Result> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  await ensureIntegrationKeys();
  try {
    await testGoogleMeet();
    return { ok: true, message: "Google Meet works: a test event with a Meet link was created and deleted again." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Google Meet test failed." };
  }
}
