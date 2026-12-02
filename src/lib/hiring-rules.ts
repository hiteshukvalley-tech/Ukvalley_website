import { APPLICATION_STATUSES, type ApplicationStatus } from "./applications-validation.ts";

// Status rules shared by the application page, the bulk change and the
// server actions (as GrowthValley's). Client-safe.

/** These statuses need the interview's date and time (Daily interviews, reminders, calendars). */
export const DATE_STATUSES: readonly ApplicationStatus[] = ["interview-scheduled", "rescheduled", "next-round"];
export const isDateStatus = (s: string): boolean => (DATE_STATUSES as readonly string[]).includes(s);

/** Hiring ended: an upcoming interview is cancelled for the interviewers. */
export const CLOSED_STATUSES: readonly ApplicationStatus[] = ["rejected", "selected", "offer-issued", "offer-accepted", "offer-declined", "hired", "not-joined"];

/** Statuses that need a date / time per person are not offered for a bulk change. */
export const BULK_STATUSES: readonly ApplicationStatus[] = APPLICATION_STATUSES.filter((s) => !DATE_STATUSES.includes(s));
/** Bulk emails go out only for these (the standard text of the status). */
export const BULK_EMAIL_STATUSES: readonly ApplicationStatus[] = ["shortlisted", "on-hold", "selected", "rejected"];

/** Offer and joining statuses: they come after Selected. */
const AFTER_SELECTION = ["offer-issued", "offer-accepted", "offer-declined", "hired", "not-joined"];

/**
 * True when a status change skips the selection step: an offer or joining status (Offer Letter
 * Issued … Did Not Join) for someone never Selected (QA: two applicants were "Did Not Join" with
 * nobody Selected). The panel asks HR to confirm; it is never refused (a correction may need it).
 */
export function skipsSelection(from: string, to: string): boolean {
  return AFTER_SELECTION.includes(to) && from !== "selected" && !AFTER_SELECTION.includes(from);
}

/** Statuses that mean the applicant was Selected (or got further). */
const SELECTED_OR_LATER: readonly string[] = ["selected", ...AFTER_SELECTION];
/** Statuses that mean an offer was made (or later). */
const OFFERED_OR_LATER: readonly string[] = AFTER_SELECTION;

/** Each step that needs an earlier one: `after` = any of these reached before; `first` = the step to set first. */
const NEEDS_EARLIER: Partial<Record<ApplicationStatus, { after: readonly string[]; first: ApplicationStatus }>> = {
  "offer-issued": { after: SELECTED_OR_LATER, first: "selected" },
  "offer-accepted": { after: OFFERED_OR_LATER, first: "offer-issued" },
  "offer-declined": { after: OFFERED_OR_LATER, first: "offer-issued" },
  hired: { after: SELECTED_OR_LATER, first: "selected" },
  "not-joined": { after: SELECTED_OR_LATER, first: "selected" },
};

/** Every status the application has been in: the current one and each one in its history. */
export function reachedStatuses(app: { status: string; statusHistory?: { from?: string; to?: string }[] }): string[] {
  const out = new Set<string>([app.status]);
  for (const h of app.statusHistory ?? []) {
    if (h.from) out.add(h.from);
    if (h.to) out.add(h.to);
  }
  return [...out];
}

/**
 * Status order (QA: two applicants were "Did Not Join" though never Selected): an offer or joining
 * status can only be set once the step before it was reached (Selected before an offer, Joined or Did
 * Not Join; Offer Letter Issued before Offer Accepted / Rejected). `reached`: reachedStatuses().
 * Returns the message to show, or null when the change is allowed. Checked on the server too.
 */
export function statusOrderError(to: string, reached: readonly string[], label: (s: ApplicationStatus) => string = (s) => s): string | null {
  if (reached.includes(to)) return null;
  const rule = NEEDS_EARLIER[to as ApplicationStatus];
  if (!rule || rule.after.some((s) => reached.includes(s))) return null;
  return `“${label(to as ApplicationStatus)}” can only be set after “${label(rule.first)}”. Set “${label(rule.first)}” first.`;
}
