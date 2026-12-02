"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/db/client";
import { addComment, setMode } from "@/lib/ai-interview/lifecycle";
import { enqueue } from "@/lib/ai-interview/jobs";
import { messageCandidate } from "@/lib/ai-interview/hr-tools";
import { interviewLink } from "@/lib/ai-interview/notify";
import { getSiteSettings } from "@/lib/settings";
import { audit, getInterview, getNotification } from "@/lib/ai-interview/store";
import { isNotificationKind } from "@/lib/ai-interview/templates";
import { writtenRefusal } from "@/lib/ai-interview/hr-detail";
import { HR_COMMENT_MAX, REMINDER_OFFSETS, companyZone, formatInZone, reminderLabel } from "@/lib/ai-interview/types";

// The interview page's extra cards (GrowthValley's AiDetailExtras): team notes,
// the accommodation answer with a note to the candidate, and "Resend" per email.

type Result = { ok: boolean; message: string };
const AREA = "ai-interviews";
const NO_DB: Result = { ok: false, message: "The database is not configured (MONGODB_URI)." };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const refresh = (id: string) => {
  revalidatePath(`/admin/ai-interviews/${id}`);
  revalidatePath("/admin/ai-interviews", "layout");
};

/** A team note (only HR sees it; separate from the decision). */
export async function addTeamNoteAction(id: string, text: string): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const t = String(text ?? "").trim().slice(0, HR_COMMENT_MAX);
  if (t.length < 2) return { ok: false, message: "Write a note." };
  try {
    await addComment(String(id), t, me.email);
    refresh(String(id));
    return { ok: true, message: "Note added." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Answers an accommodation request (GrowthValley's decideAccommodation): "Allow text-only interview"
 * (refused once the link has closed) emails the candidate with HR's note; "Arrange another way myself"
 * keeps the video interview and sends nothing: HR contacts the candidate themselves (e.g. a phone interview).
 */
export async function answerAccommodationAction(id: string, answer: "allow" | "decline", note: string): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const text = String(note ?? "").replace(/\r\n/g, "\n").trim().slice(0, 500);
  if (answer !== "allow" && answer !== "decline") return { ok: false, message: "Choose an answer." };
  try {
    const i = await getInterview(String(id));
    if (!i) return { ok: false, message: "That interview no longer exists." };
    if (!i.accommodation?.requestedAt) return { ok: false, message: "The candidate has not asked for another way to take this interview." };
    if (i.status !== "accommodation" || i.accommodation.resolvedAt) return { ok: false, message: "This request has already been answered." };
    if (answer === "allow") {
      const refusal = writtenRefusal(i);
      if (refusal) return { ok: false, message: refusal };
    }
    const updated = await setMode(i.id, answer === "allow" ? "text" : "video", me.email, text);
    if (answer === "decline") {
      refresh(i.id);
      return { ok: true, message: "Request declined" };
    }
    // GrowthValley: "Allow" always emails the candidate "Your AI interview can be taken in writing",
    // with HR's note, the interview link (button) and the deadline.
    const now = updated ?? i;
    const link = now.schedule && ["scheduled", "interrupted"].includes(now.status) ? interviewLink(now) : null;
    const site = await getSiteSettings().catch(() => null);
    const subject = `Your AI interview can be taken in writing: ${i.position}${site?.name ? ` | ${site.name}` : ""}`;
    const body = `Dear ${i.candidate.name},\n\nThank you for letting us know. You can now take your AI interview for the position of ${i.position} without a camera or microphone: the questions are shown on screen and you type your answers.${text ? `\n\n${text}` : ""}${
      link && now.schedule ? `\n\nPlease complete it before ${formatInZone(now.schedule.closesAt, companyZone(now.config))}.` : ""
    }`;
    let sent = false;
    try {
      await messageCandidate(i.id, subject, body, me.email, link ? { button: { label: "Open AI Interview", href: link } } : {});
      sent = true;
    } catch {
      // Saved anyway; the email problem shows in the notification log.
    }
    refresh(i.id);
    return { ok: true, message: sent ? "Text-only interview allowed; the candidate has been emailed" : "Text-only interview allowed. The email could not be sent (see Notifications)." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Sends one email (or WhatsApp message) of the notification log again, with the interview's current details. */
export async function resendNotificationAction(logId: string): Promise<Result> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    const log = await getNotification(String(logId));
    if (!log) return { ok: false, message: "That notification no longer exists." };
    if (!isNotificationKind(log.kind) || log.channel === "calendar") return { ok: false, message: "This message can't be sent again from here." };
    const i = await getInterview(log.interviewId);
    if (!i) return { ok: false, message: "That interview no longer exists." };
    if (["invite", "reminder"].includes(log.kind) && !(i.schedule && ["scheduled", "interrupted", "accommodation"].includes(i.status))) {
      return { ok: false, message: "The interview link is no longer open, so this email would not work. Give a new time first." };
    }
    // Only this channel, with the reminder's time when it was one (its label is on the log line).
    const offset = log.kind === "reminder" ? REMINDER_OFFSETS.find((o) => log.detail?.startsWith(reminderLabel[o])) : undefined;
    const version = i.schedule?.version ?? 0;
    await enqueue(`notify:${i.id}:${log.kind}:v${version}:${log.channel}:resend:${Date.now()}`, "notify", i.id, new Date(), {
      kind: log.kind, channel: log.channel, ...(offset !== undefined ? { offset } : {}), version, logId: randomUUID(),
      // Tagged "sent again" in Email logs, linked to the line it repeats (the notification's id is that line's id).
      ...(log.channel === "email" ? { resendOf: log.id } : {}),
    });
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "notification_resent", by: me.email, detail: `${log.kind} (${log.channel})` });
    refresh(i.id);
    revalidatePath("/admin/ai-interviews/notifications");
    return { ok: true, message: "Queued to send again." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
