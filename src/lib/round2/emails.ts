import "server-only";
import { sendMail, type MailMessage } from "@/lib/mailer";
import { logEmail, type EmailKind } from "@/lib/email-logs-store";
import { emailBrand, withLogo } from "@/lib/application-emails";
import { renderApplicantEmail, type EditableEmail, type Extras } from "@/lib/application-status-emails";
import { isApplicationStatus, type ApplicationStatus } from "@/lib/applications-validation";
import { getSiteSettings } from "@/lib/settings";
import { interviewBaseUrl } from "@/lib/ai-interview/notify";
import { DEFAULT_TEXTS, durationText, fill, type Round2Settings } from "./shared";
import { longDateTime, tzLabel, tzOr } from "./timezone";
import type { BookingDoc } from "./store";

// Round 2 booking emails, in the same branded layout as every applicant email
// (application-status-emails.ts), from "Ukvalley HR Team" with replies going
// to HR, logged in Admin → Careers → Email logs. Server-only.

const HR_NAME = "Ukvalley HR Team";
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const company = async () => (await getSiteSettings()).name || "Ukvalley Technologies";

/** The candidate's booking page. */
export const bookingLink = (token: string) => `${interviewBaseUrl()}/interview/book/${token}`;

type Applicant = { applicationId: string; name: string; email: string; position: string; status: string; appliedOn?: Date };

/**
 * Sends one applicant email (branded layout) and logs it. Never throws:
 * returns "sent" or "failed" with the error, as GrowthValley's sendAndLog.
 */
export async function sendApplicantMail(
  to: Applicant,
  opts: {
    kind: EmailKind;
    status: ApplicationStatus;
    email: EditableEmail;
    extras?: Extras;
    rows?: [string, string][];
    detailsHeading?: string;
    button?: { label: string; href: string };
    /** header badge (as GrowthValley: "Book Your Interview", "Interview Booking"…) */
    badge?: string;
    attachments?: NonNullable<MailMessage["attachments"]>;
    sentBy?: string;
  }
): Promise<{ result: "sent" | "failed"; error?: string }> {
  const settings = await getSiteSettings();
  const { brand, attachments } = await withLogo(emailBrand(settings));
  const { subject, html, text } = renderApplicantEmail({
    status: opts.status,
    applicant: { id: to.applicationId, name: to.name, position: to.position, appliedOn: to.appliedOn ?? new Date() },
    email: opts.email,
    extras: opts.extras,
    brand,
    ...(opts.rows ? { rows: opts.rows } : {}),
    ...(opts.detailsHeading !== undefined ? { detailsHeading: opts.detailsHeading } : {}),
    ...(opts.button ? { button: opts.button } : {}),
    ...(opts.badge ? { badge: opts.badge } : {}),
  });
  const entry = {
    kind: opts.kind,
    to: to.email,
    subject,
    applicationId: to.applicationId,
    applicantName: to.name,
    applicantEmail: to.email,
    position: to.position,
    status: (isApplicationStatus(to.status) ? to.status : opts.status) as ApplicationStatus,
    sentBy: opts.sentBy ?? "",
    body: [opts.email.message, opts.email.closing].map((x) => x?.trim()).filter(Boolean).join("\n\n"),
  };
  try {
    await sendMail({
      to: to.email,
      subject,
      text,
      html,
      attachments: [...attachments, ...(opts.attachments ?? [])],
      fromName: HR_NAME,
      ...(settings.hr.email ? { replyTo: settings.hr.email } : {}),
    });
  } catch (e) {
    await logEmail({ ...entry, result: "failed", error: reason(e) });
    return { result: "failed", error: reason(e) };
  }
  await logEmail({ ...entry, result: "sent" });
  return { result: "sent" };
}

const applicantOf = (b: BookingDoc, status = "next-round"): Applicant => ({ applicationId: b.applicationId, name: b.candidateName, email: b.candidateEmail, position: b.position, status });

/** The booking link (invite) or the reminder to book. */
export async function sendBookingEmail(b: BookingDoc, token: string, s: Round2Settings, type: "invite" | "reminder", appStatus: string, sentBy = "") {
  const tz = tzOr(s.timezone);
  const vars = {
    name: b.candidateName || "Candidate",
    position: b.position || "the open position",
    company: await company(),
    round: s.roundName,
    duration: durationText(s.slotMinutes),
    deadline: longDateTime(b.expiresAt, tz),
    timezone: tzLabel(tz),
  };
  const tpl = s.texts[type] || DEFAULT_TEXTS[type];
  return sendApplicantMail(applicantOf(b, appStatus), {
    kind: type === "reminder" ? "booking-reminder" : "booking-invite",
    status: "next-round",
    badge: type === "reminder" ? "Reminder: Book Your Interview" : "Book Your Interview",
    email: { subject: fill(tpl.subject, vars), message: fill(tpl.message, vars), closing: "If none of the times suit you, please reply to this email and we will help you." },
    detailsHeading: "Interview Details",
    rows: [
      ["Position", b.position],
      ["Round", s.roundName],
      ["Length", vars.duration],
      ["Mode", s.meeting === "google" ? "Online (Google Meet)" : "Online"],
      ["Book before", `${vars.deadline} (${vars.timezone})`],
    ],
    button: { label: "Choose Your Interview Time", href: bookingLink(token) },
    sentBy,
  });
}

/** A short update to the candidate (cancelled, choose a new time); `attachments`: e.g. the calendar cancel. */
export async function sendUpdateEmail(
  b: BookingDoc,
  appStatus: string,
  email: { subject: string; message: string; closing?: string },
  sentBy = "",
  opts: { attachments?: NonNullable<MailMessage["attachments"]> } = {}
) {
  return sendApplicantMail(applicantOf(b, appStatus), {
    kind: "booking-update",
    status: "next-round",
    badge: "Interview Booking",
    email: { subject: email.subject, message: email.message, closing: email.closing ?? "" },
    detailsHeading: "",
    rows: [],
    sentBy,
    ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
  });
}
