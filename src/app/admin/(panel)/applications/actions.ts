"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin-session";
import type { SessionUser } from "@/lib/admin-auth";
import { hasDatabaseUrl } from "@/lib/db/client";
import {
  NOTE_TEXT_MAX, addNote, cancelInterview, closeDuplicates, deleteApplication, deleteNote, getApplication, getApplications, recordStatusEmail, replaceResume,
  saveInterviewEntry, updateApplication, type Application, type NoteEntry, type StatusEmailRecord,
} from "@/lib/applications-store";
import {
  applicationStatusLabel, isApplicationStatus, isEmailStatus, isInterviewStatus, resumeKind, type ApplicationStatus,
} from "@/lib/applications-validation";
import { cleanExtras, statusEmailTemplate, STATUS_EMAIL_BODY_MAX, STATUS_EMAIL_SUBJECT_MAX, STATUS_FIELDS, type Extras } from "@/lib/application-status-emails";
import { emailBrand, sendStatusEmail } from "@/lib/application-emails";
import { applicantIcs, cancelForInterviewers, companyInterviewZone, currentInterview, inviteMessage, syncInterviewers } from "@/lib/interview-calendar";
import { INTERVIEW_ZONE_KEY, interviewStart, interviewZoneOf } from "@/lib/interview-zone";
import { readInterviewTeam, validateInterviewers } from "@/lib/interview-team";
import { isIsoDate } from "@/lib/careers-shared";
import { BULK_EMAIL_STATUSES, BULK_STATUSES, CLOSED_STATUSES, DATE_STATUSES, reachedStatuses, statusOrderError } from "@/lib/hiring-rules";
import { hasMailer } from "@/lib/mailer";
import { getProfile } from "@/lib/profiles-store";
import { getSiteSettings } from "@/lib/settings";
import { deleteForApplication, hrTimeClash, syncFromApplication } from "@/lib/round2/service";
import { durationOf } from "@/lib/interview-team";

export type ApplicationFormState = {
  status?: "saved" | "error";
  message?: string;
  errors?: Record<string, string>;
  values?: { status: string; note: string };
  nonce?: number;
};

export type ActionResult = { ok: boolean; message?: string };

const NO_DB = "Database is not connected (MONGODB_URI missing).";
const dbMessage = (e: unknown) => (e instanceof Error ? e.message : "database error");
const NOTE_MAX = 2000;


function refresh(id?: string) {
  revalidatePath("/admin/applications");
  revalidatePath("/admin/applications/applicants");
  revalidatePath("/admin/interviews");
  if (id) revalidatePath(`/admin/applications/${id}`);
  revalidatePath("/admin");
}

/** The signed-in user's name for the status history and notes (else their email). */
async function whoOf(user: SessionUser): Promise<string> {
  const profile = await getProfile(user).catch(() => null);
  return (profile?.name?.trim() || user.email).slice(0, 200);
}

/** The interview details that matter for "did it change?" (date, time, place, team, round). */
const interviewKey = (x: Record<string, string> | undefined) =>
  JSON.stringify([
    ...["interviewDate", "interviewTime", "interviewMode", "interviewVenue", "interviewAgenda", "interviewRound", "interviewers", "interviewDuration"].map((k) => (x?.[k] ?? "").trim()),
    // The zone the time is in (India time for interviews saved before the zone was kept).
    interviewZoneOf(x),
  ]);

export async function updateApplicationAction(
  id: string,
  _prev: ApplicationFormState,
  formData: FormData
): Promise<ApplicationFormState> {
  id = String(id);
  const user = await requireAdmin("applications");
  const status = String(formData.get("status") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  // "Save status" (beside the Status box) saves only the status: not the note, and no email.
  const statusOnly = formData.get("intent") === "status";
  // Optional email to the applicant about the status (subject and messages as HR left them).
  const sendEmail = !statusOnly && formData.get("sendEmail") === "1";
  const notifyTeam = formData.get("notifyTeam") !== "0";
  const subject = String(formData.get("emailSubject") ?? "").replace(/\s+/g, " ").trim();
  const text = (k: string) => String(formData.get(k) ?? "").replace(/\r\n?/g, "\n").trim();
  const message = text("emailMessage");
  const closing = text("emailClosing");
  const edited = formData.get("emailEdited") === "1";
  const team = readInterviewTeam(formData);
  let extras: Extras = {};
  if (isApplicationStatus(status)) {
    for (const f of STATUS_FIELDS[status]) extras[f.key] = text(`extra.${f.key}`);
    if (isInterviewStatus(status) && team.interviewers.length) {
      extras.interviewers = JSON.stringify(team.interviewers);
      extras.interviewDuration = String(team.duration);
    } else if (isInterviewStatus(status) && STATUS_FIELDS[status].length) {
      extras.interviewDuration = String(team.duration);
    }
    extras = cleanExtras(status, extras);
  }
  const values = { status, note };
  const nonce = Date.now();

  const errors: Record<string, string> = {};
  if (!isApplicationStatus(status)) errors.status = "Choose one of the listed statuses.";
  if (!statusOnly && note.length > NOTE_MAX) errors.note = `Note must be ${NOTE_MAX} characters or fewer.`;
  if (sendEmail && isApplicationStatus(status) && !isEmailStatus(status)) {
    errors.status = "No email is sent for this status. Untick “Send email when I save” or choose a status that has an email.";
  } else if (sendEmail) {
    if (!subject) errors.emailSubject = "Enter the email subject.";
    else if (subject.length > STATUS_EMAIL_SUBJECT_MAX) errors.emailSubject = `Subject must be ${STATUS_EMAIL_SUBJECT_MAX} characters or fewer.`;
    if (message.length < 10) errors.emailMessage = "Write the message to the applicant.";
    else if (message.length > STATUS_EMAIL_BODY_MAX) errors.emailMessage = `Message must be ${STATUS_EMAIL_BODY_MAX} characters or fewer.`;
    if (closing.length > STATUS_EMAIL_BODY_MAX) errors.emailClosing = `Closing must be ${STATUS_EMAIL_BODY_MAX} characters or fewer.`;
    if (!(await hasMailer(user.id))) errors.emailSubject = "Email is not set up yet — add your own SMTP in Settings, or HR or an admin can add the company email in Settings → Connected services.";
  }
  if (isApplicationStatus(status) && isInterviewStatus(status) && team.interviewers.length) Object.assign(errors, validateInterviewers(team.interviewers));
  if (!hasDatabaseUrl()) return { status: "error", message: NO_DB, values, nonce };

  const app = await getApplication(id);
  if (!app) return { status: "error", message: "This application no longer exists.", values, nonce };
  // Status order (QA): an offer or joining status only after the step before it (hiring-rules.ts).
  const orderError = isApplicationStatus(status) ? statusOrderError(status, reachedStatuses(app), (s) => applicationStatusLabel[s]) : null;
  if (orderError) return { status: "error", message: orderError, errors: { status: orderError }, values, nonce };
  const before = currentInterview(app);
  const hasLive = !!before && !before.cancelled;

  // The interview typed for this status (date and time both given and valid).
  const date = extras.interviewDate ?? "";
  const time = extras.interviewTime ?? "";
  const typed = !!date || !!time;
  const validTyped = isIsoDate(date) && /^\d{2}:\d{2}$/.test(time);
  if (isApplicationStatus(status) && (DATE_STATUSES.includes(status) || (isInterviewStatus(status) && sendEmail && STATUS_FIELDS[status].some((f) => f.key === "interviewDate")))) {
    // Moving INTO an interview status needs the date and time, email or not (as GrowthValley,
    // QA 2026-11-27): otherwise the interview never shows under Daily interviews. An
    // interview email needs them too (it also puts it in the calendars and reminders).
    const needed = (sendEmail && STATUS_FIELDS[status].some((f) => f.key === "interviewDate")) || (status !== app.status && !hasLive);
    if ((needed || typed) && !validTyped) {
      if (!date) errors["extra.interviewDate"] = "Choose the interview date.";
      if (!time) errors["extra.interviewTime"] = "Choose the interview time.";
      if (date && time) errors["extra.interviewDate"] = "Choose a valid interview date and time.";
    }
  }
  if (Object.keys(errors).length) {
    const interviewMissing = errors["extra.interviewDate"] || errors["extra.interviewTime"];
    return {
      status: "error",
      message: interviewMissing && isApplicationStatus(status) ? `Choose the interview date and time for “${applicationStatusLabel[status]}” first.` : "Please fix the highlighted fields.",
      errors,
      values,
      nonce,
    };
  }
  const st = status as ApplicationStatus;
  // The day and time were typed in the company time zone: kept with the interview (interview-zone.ts).
  if (validTyped && isInterviewStatus(st)) extras[INTERVIEW_ZONE_KEY] = await companyInterviewZone();
  // Round 2 "one candidate at a time": HR can't put this interview on a time another candidate has.
  if (validTyped && isInterviewStatus(st) && (!hasLive || interviewKey(before?.details) !== interviewKey(extras))) {
    const start = interviewStart(date, time, extras[INTERVIEW_ZONE_KEY]) ?? new Date(NaN);
    const clash = await hrTimeClash(id, start, durationOf(extras)).catch(() => null);
    if (clash) {
      const when = clash.at.toLocaleString("en-IN", { timeZone: clash.timezone || "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
      return {
        status: "error",
        message: `${clash.name} already has an interview at ${when}. "Only one candidate at any time" is on in Round 2 booking settings: choose another time.`,
        errors: { "extra.interviewDate": `Clashes with ${clash.name}'s interview (${when}).` },
        values,
        nonce,
      };
    }
  }
  const by = await whoOf(user);
  // The Round 2 booking id of the current interview stays with it (Round 2 reads it).
  if (before?.details.round2BookingId && !extras.round2BookingId) extras.round2BookingId = before.details.round2BookingId;

  try {
    const found = await updateApplication(id, statusOnly ? { status: st } : { status: st, note }, { by, via: "manual" });
    if (!found) return { status: "error", message: "This application no longer exists.", values, nonce };
  } catch (e) {
    return { status: "error", message: `Could not save: ${dbMessage(e)}`, values, nonce };
  }

  const settings = await getSiteSettings();
  const ctx = { brand: emailBrand(settings), organizer: settings.hr.email, sentBy: user.email, senderId: user.id };
  const details = Object.fromEntries(Object.entries(extras).filter(([, v]) => v));
  const interviewEntry = (emailed: boolean, subj: string): StatusEmailRecord => ({
    status: st, subject: subj, edited, details, sentBy: user.email, sentAt: new Date(), ...(emailed ? {} : { emailed: false }),
  });
  const interviewChanged = isInterviewStatus(st) && validTyped && (!hasLive || interviewKey(before?.details) !== interviewKey(details));
  let invites = "";

  // Hiring ended: an upcoming interview is cancelled (and leaves the interviewers' calendars).
  if (st !== app.status && CLOSED_STATUSES.includes(st) && hasLive && before?.start && before.start.getTime() > Date.now()) {
    const cancellation = { at: new Date(), by: user.email, reason: `Hiring ended: ${applicationStatusLabel[st]}` };
    await cancelInterview(id, cancellation).catch(() => {});
    const inv = await cancelForInterviewers(app, { ...ctx, reason: cancellation.reason }).catch(() => null);
    invites = inviteMessage(inv);
  }

  if (!sendEmail) {
    // Interview details typed under the status (no email): saved with it, so the interview
    // shows under Daily interviews and gets its reminders and calendar invites.
    if (interviewChanged) {
      try {
        await saveInterviewEntry(id, interviewEntry(false, `${applicationStatusLabel[st]} (saved without email)`), by);
        const after = await getApplication(id);
        if (after) invites += inviteMessage(await syncInterviewers(after, before, { ...ctx, notify: notifyTeam }).catch(() => null));
      } catch (e) {
        await syncFromApplication(id, user.email);
    refresh(id);
        return { status: "error", message: `Status saved, but the interview could not be saved: ${dbMessage(e)}`, values, nonce };
      }
    }
    await syncFromApplication(id, user.email);
    refresh(id);
    if (statusOnly) return { status: "saved", message: `Status saved: ${applicationStatusLabel[st]}.${invites}`, values, nonce };
    return { status: "saved", message: `Application updated.${invites}`, values, nonce };
  }

  // The status is saved either way; only the email can still fail.
  const fresh = (await getApplication(id)) ?? app;
  // The interview goes into the applicant's calendar with the email.
  const withEntry: Application = interviewChanged || (isInterviewStatus(st) && validTyped)
    ? { ...fresh, statusEmails: [...(fresh.statusEmails ?? []), interviewEntry(true, subject)], interviewCancelled: undefined }
    : fresh;
  const ics = isInterviewStatus(st) && validTyped ? await applicantIcs(withEntry, "REQUEST", settings.hr.email).catch(() => null) : null;
  try {
    await sendStatusEmail(fresh, {
      status: st,
      email: { subject, message, closing },
      extras,
      brand: emailBrand(settings),
      replyTo: settings.hr.email || undefined,
      sentBy: user.email,
      senderId: user.id,
      ...(ics ? { attachments: [ics] } : {}),
    });
  } catch (e) {
    // The interview is kept (as GrowthValley), so it still shows under Daily interviews.
    if (interviewChanged) {
      await saveInterviewEntry(id, interviewEntry(false, subject), by).catch(() => {});
      const after = await getApplication(id);
      if (after) invites += inviteMessage(await syncInterviewers(after, before, { ...ctx, notify: notifyTeam }).catch(() => null));
    }
    await syncFromApplication(id, user.email);
    refresh(id);
    // The form keeps the draft so HR can try again.
    return { status: "error", message: `Status saved, but the email could not be sent: ${dbMessage(e)}.${invites}`, values, nonce };
  }
  try {
    if (interviewChanged || (isInterviewStatus(st) && validTyped)) await saveInterviewEntry(id, interviewEntry(true, subject), by);
    else await recordStatusEmail(id, { status: st, subject, edited, sentBy: user.email, sentAt: new Date(), ...(Object.keys(details).length ? { details } : {}) });
  } catch {
    // The email went out; only its line in the history is missing.
  }
  if (isInterviewStatus(st) && validTyped) {
    const after = await getApplication(id);
    if (after) invites += inviteMessage(await syncInterviewers(after, before, { ...ctx, notify: notifyTeam }).catch(() => null));
  }
  await syncFromApplication(id, user.email);
  refresh(id);
  return { status: "saved", message: `Application updated and email sent to ${fresh.email}.${invites}`, values, nonce };
}

export async function deleteApplicationAction(id: string): Promise<ActionResult> {
  id = String(id);
  await requireAdmin("applications");
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  try {
    await deleteForApplication(id).catch(() => {});
    await deleteApplication(id);
  } catch (e) {
    return { ok: false, message: `Could not delete: ${dbMessage(e)}` };
  }
  refresh();
  redirect("/admin/applications/applicants?saved=deleted");
}

// ---------- Bulk status change (Applicants table) ----------


export type BulkRow = { id: string; name: string; ok: boolean; message: string; emailed?: boolean; emailFailed?: boolean };
export type BulkResult = { ok: boolean; message: string; results: BulkRow[]; done: number; skipped: number; emailed: number; emailFailed: number };

/**
 * Bulk status change (as GrowthValley): each ticked applicant goes through the
 * same save as the application page, one after another, so a problem with one
 * never stops the rest. With `sendEmail` each one gets the standard text of
 * the status (with their own name and role).
 */
export async function bulkStatusAction(rawIds: string[], rawStatus: string, rawSendEmail: boolean): Promise<BulkResult> {
  const user = await requireAdmin("applications");
  const ids = [...new Set((Array.isArray(rawIds) ? rawIds : []).map(String))].slice(0, 200);
  const fail = (message: string): BulkResult => ({ ok: false, message, results: [], done: 0, skipped: 0, emailed: 0, emailFailed: 0 });
  if (!ids.length) return fail("Tick at least one applicant.");
  if (!isApplicationStatus(rawStatus) || !BULK_STATUSES.includes(rawStatus)) return fail("Choose the new status first.");
  const status = rawStatus;
  const sendEmail = rawSendEmail === true && BULK_EMAIL_STATUSES.includes(status);
  if (!hasDatabaseUrl()) return fail(NO_DB);
  if (sendEmail && !(await hasMailer(user.id))) {
    return fail("Email is not set up yet, so no emails can be sent. Untick “Email each applicant” (or set up SMTP in Settings).");
  }
  const by = await whoOf(user);
  const settings = sendEmail ? await getSiteSettings() : null;
  const apps = new Map((await getApplications(ids)).map((a) => [a.id, a]));
  const results: BulkRow[] = [];
  for (const id of ids) {
    const a = apps.get(id);
    if (!a) {
      results.push({ id, name: "", ok: false, message: "Not found (deleted meanwhile?)" });
      continue;
    }
    if (a.status === status) {
      results.push({ id, name: a.name, ok: false, message: "Already in this status" });
      continue;
    }
    const orderError = statusOrderError(status, reachedStatuses(a), (s) => applicationStatusLabel[s]);
    if (orderError) {
      results.push({ id, name: a.name, ok: false, message: `Skipped: ${orderError}` });
      continue;
    }
    try {
      await updateApplication(id, { status }, { by, via: "bulk" });
      await syncFromApplication(id, user.email);
    } catch (e) {
      results.push({ id, name: a.name, ok: false, message: `Skipped: ${dbMessage(e)}` });
      continue;
    }
    if (!sendEmail || !isEmailStatus(status)) {
      results.push({ id, name: a.name, ok: true, message: "Status changed" });
      continue;
    }
    if (!a.email.trim()) {
      results.push({ id, name: a.name, ok: true, message: "Status changed; no email address, so no email" });
      continue;
    }
    const email = statusEmailTemplate(status, { id: a.id, name: a.name, position: a.position, appliedOn: a.createdAt });
    try {
      await sendStatusEmail({ ...a, status }, {
        status, email, extras: {}, brand: emailBrand(settings!), replyTo: settings!.hr.email || undefined, sentBy: user.email, senderId: user.id,
      });
      await recordStatusEmail(id, { status, subject: email.subject, edited: false, sentBy: user.email, sentAt: new Date() }).catch(() => {});
      results.push({ id, name: a.name, ok: true, message: "Status changed and emailed", emailed: true });
    } catch (e) {
      results.push({ id, name: a.name, ok: true, message: `Status changed, but the email failed: ${dbMessage(e)}`, emailFailed: true });
    }
  }
  refresh();
  const done = results.filter((r) => r.ok).length;
  const emailed = results.filter((r) => r.emailed).length;
  const emailFailed = results.filter((r) => r.emailFailed).length;
  const skipped = results.length - done;
  const message = `${done} moved to “${applicationStatusLabel[status]}”${sendEmail ? `, ${emailed} emailed` : ""}${emailFailed ? `, ${emailFailed} email(s) failed` : ""}${skipped ? `, ${skipped} skipped` : ""}.`;
  return { ok: !skipped && !emailFailed, message, results, done, skipped, emailed, emailFailed };
}

// ---------- Repeat applicant: close duplicates ----------

/**
 * Closes the ticked other "New Application" ones from the same person as duplicates of this one
 * (status Rejected, marked as a duplicate, with a note). No email goes to the applicant.
 */
export async function closeDuplicatesAction(keepId: string, rawIds: string[]): Promise<ActionResult> {
  const user = await requireAdmin("applications");
  const ids = (Array.isArray(rawIds) ? rawIds : []).map(String).slice(0, 100);
  if (!ids.length) return { ok: false, message: "Tick the applications to close first." };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  const keep = await getApplication(String(keepId));
  if (!keep) return { ok: false, message: "This application no longer exists." };
  try {
    const n = await closeDuplicates(keep, ids, { id: user.id, name: await whoOf(user) });
    refresh(keep.id);
    for (const id of ids) revalidatePath(`/admin/applications/${id}`);
    if (!n) return { ok: false, message: "Nothing was closed: those applications are no longer “New Application”." };
    return { ok: true, message: `${n} duplicate application${n === 1 ? "" : "s"} closed (no email sent).` };
  } catch (e) {
    return { ok: false, message: `Could not close them: ${dbMessage(e)}` };
  }
}

// ---------- Notes log ----------

export type NotesResult = { ok: true; notes: NoteEntry[] } | { ok: false; message: string };

export async function addNoteAction(id: string, rawText: string): Promise<NotesResult> {
  const user = await requireAdmin("applications");
  const text = String(rawText ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return { ok: false, message: "Write the note first." };
  if (text.length > NOTE_TEXT_MAX) return { ok: false, message: `A note must be ${NOTE_TEXT_MAX} characters or fewer.` };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  try {
    const notes = await addNote(String(id), text, { id: user.id, name: await whoOf(user) });
    if (!notes) return { ok: false, message: "This application no longer exists." };
    revalidatePath(`/admin/applications/${id}`);
    return { ok: true, notes };
  } catch (e) {
    return { ok: false, message: `Could not add the note: ${dbMessage(e)}` };
  }
}

export async function deleteNoteAction(id: string, noteId: string): Promise<NotesResult> {
  const user = await requireAdmin("applications");
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  // The writer of a note, or a full-access admin, can delete it.
  const fullAdmin = user.role === "admin" && !user.access;
  try {
    const r = await deleteNote(String(id), String(noteId), user, fullAdmin);
    if (typeof r === "string") return { ok: false, message: r };
    revalidatePath(`/admin/applications/${id}`);
    return { ok: true, notes: r };
  } catch (e) {
    return { ok: false, message: `Could not delete the note: ${dbMessage(e)}` };
  }
}

// ---------- Resume upload ----------

const RESUME_MAX = 5 * 1024 * 1024;

/**
 * Upload (or replace) the resume from the application page: PDF or DOCX up to 5 MB, the same
 * rule as the public form (QA #59: an old .doc can't be shown in HR's resume viewer).
 */
export async function uploadResumeAction(id: string, formData: FormData): Promise<ActionResult> {
  await requireAdmin("applications");
  const file = formData.get("resume");
  if (!file || typeof file === "string" || file.size === 0) return { ok: false, message: "Choose a PDF or DOCX file." };
  if (file.size > RESUME_MAX) return { ok: false, message: "The resume must be 5 MB or smaller." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  // The name can be faked: resumeKind checks the file itself (PDF "%PDF-", DOCX a zip "PK").
  const kind = resumeKind(file.name, bytes);
  if ("error" in kind) return { ok: false, message: kind.error.replace("Please upload your resume", "Upload the resume") };
  if (!hasDatabaseUrl()) return { ok: false, message: NO_DB };
  try {
    const app = await replaceResume(String(id), { bytes, name: file.name, contentType: kind.mime });
    if (!app) return { ok: false, message: "This application no longer exists." };
  } catch (e) {
    return { ok: false, message: `Could not save the resume: ${dbMessage(e)}` };
  }
  refresh(String(id));
  return { ok: true, message: "Resume saved" };
}
