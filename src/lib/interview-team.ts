// The people taking an interview and its length (as GrowthValley's
// InterviewersEditor): 1 to 10 interviewers, each with a name, an email (the
// calendar invite and the reminders go there) and an optional phone. Stored
// with the interview entry's details as `interviewers` (JSON text) and
// `interviewDuration` (minutes), next to the date, time, mode and venue.
// Older entries carry one interviewer as interviewerName / Email / Phone.
// Client-safe.

export type Interviewer = { name: string; email: string; phone: string };

export const MAX_INTERVIEWERS = 10;
export const INTERVIEW_DURATIONS = [15, 30, 45, 60, 90, 120] as const;
export const DEFAULT_DURATION = 60;
export const INTERVIEW_MODES = ["Online", "Offline", "Phone"] as const;

export const blankInterviewer = (): Interviewer => ({ name: "", email: "", phone: "" });

/** "45 minutes", "1 hour", "1 h 30 min", "2 hours". */
export const durationLabel = (m: number) =>
  m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} hour${m > 60 ? "s" : ""}`;

/** "1 hour", "45 minutes", "1 hour 30 minutes" (in emails). */
export function durationText(min: number | string): string {
  const m = Number(min);
  if (!m) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  return [h ? `${h} hour${h > 1 ? "s" : ""}` : "", r ? `${r} minutes` : ""].filter(Boolean).join(" ");
}

/** Rows with something typed in (blank rows are not saved). */
export const filledInterviewers = (list: Interviewer[]) =>
  list.map((p) => ({ name: p.name.trim(), email: p.email.trim().toLowerCase(), phone: p.phone.trim() })).filter((p) => p.name || p.email || p.phone);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** As GrowthValley's phone rule: digits with an optional leading +, spaces, hyphens or brackets, 7 to 15 digits. */
const isValidPhone = (v: string) => /^\+?[\d\s()-]+$/.test(v) && v.replace(/\D/g, "").length >= 7 && v.replace(/\D/g, "").length <= 15;

/** Field errors as `interviewers.<i>.<name|email|phone>`, plus `interview.interviewers` for the list (GrowthValley's messages). */
export function validateInterviewers(list: Interviewer[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (list.length > MAX_INTERVIEWERS) e["interview.interviewers"] = `Add at most ${MAX_INTERVIEWERS} interviewers.`;
  const seen = new Set<string>();
  list.forEach((p, i) => {
    if (!p.name) e[`interviewers.${i}.name`] = "Enter the interviewer's name.";
    else if (p.name.length > 100) e[`interviewers.${i}.name`] = "Name must be 100 characters or fewer.";
    if (!EMAIL.test(p.email) || p.email.length > 200) e[`interviewers.${i}.email`] = "Enter a valid email address (the calendar invite goes there).";
    else if (seen.has(p.email)) e[`interviewers.${i}.email`] = "This interviewer is already in the list.";
    seen.add(p.email);
    if (p.phone && !isValidPhone(p.phone)) e[`interviewers.${i}.phone`] = "Enter a valid phone number, or leave it empty.";
  });
  return e;
}

/** The interviewers saved in an interview entry's details (JSON, or the older single fields). */
export function interviewersOf(details: Record<string, string> | undefined): Interviewer[] {
  if (!details) return [];
  if (details.interviewers) {
    try {
      const list = JSON.parse(details.interviewers) as unknown;
      if (Array.isArray(list)) {
        return list
          .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
          .map((p) => ({ name: String(p.name ?? ""), email: String(p.email ?? ""), phone: String(p.phone ?? "") }))
          .filter((p) => p.name || p.email)
          .slice(0, MAX_INTERVIEWERS);
      }
    } catch {
      // not JSON: fall through to the older fields
    }
  }
  const one = { name: (details.interviewerName ?? "").trim(), email: (details.interviewerEmail ?? "").trim(), phone: (details.interviewerPhone ?? "").trim() };
  return one.name || one.email ? [one] : [];
}

/** The interview's length in minutes (default 60). */
export function durationOf(details: Record<string, string> | undefined): number {
  const n = Number(details?.interviewDuration);
  return (INTERVIEW_DURATIONS as readonly number[]).includes(n) ? n : DEFAULT_DURATION;
}

/** Reads the editor's hidden fields from a form: `interviewers` (JSON) and `interviewDuration`. */
export function readInterviewTeam(formData: FormData): { interviewers: Interviewer[]; duration: number } {
  let raw: unknown = [];
  try {
    raw = JSON.parse(String(formData.get("interviewers") ?? "[]"));
  } catch {
    raw = [];
  }
  const list = Array.isArray(raw)
    ? raw
        .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
        .map((p) => ({ name: String(p.name ?? "").slice(0, 200), email: String(p.email ?? "").slice(0, 300), phone: String(p.phone ?? "").slice(0, 60) }))
    : [];
  const d = Number(formData.get("interviewDuration"));
  return {
    interviewers: filledInterviewers(list).slice(0, MAX_INTERVIEWERS + 1),
    duration: (INTERVIEW_DURATIONS as readonly number[]).includes(d) ? d : DEFAULT_DURATION,
  };
}
