// The daily digest email to HR (GrowthValley's aiInterviewInbox.js digest),
// the pure parts: whether it is due, and its text. In the company time zone
// (Settings → time zone; India time by default).

import { safeTimeZone, zoneDay, zoneHour } from "./types.ts";

/** "2026-11-30" in the company time zone (India time by default). */
export const istDate = (d: Date, timeZone = "Asia/Kolkata") => zoneDay(d, timeZone);
/** The hour (0–23) in the company time zone (India time by default). */
export const istHour = (d: Date, timeZone = "Asia/Kolkata") => zoneHour(d, timeZone);

/** Due: switched on, at or after its hour (company time zone), not sent yet that day. */
export function digestDue(o: { enabled: boolean; hour: number; lastDate?: string | null; now?: Date; timeZone?: string }): boolean {
  if (!o.enabled) return false;
  const now = o.now ?? new Date();
  const tz = safeTimeZone(o.timeZone);
  return istHour(now, tz) >= (Number.isInteger(o.hour) ? o.hour : 9) && o.lastDate !== istDate(now, tz);
}

export type DigestRow = { name: string; position: string; score?: number | null; status?: string; closesAt?: Date | null };
export type DigestData = {
  completed: DigestRow[]; awaitingCount: number; awaiting: DigestRow[]; noShows: DigestRow[]; expiring: DigestRow[];
  /** scored in the last 24 hours at or above the automation "priority" score */
  priority?: DigestRow[];
  /** The Dashboard's "Needs action" rules with a count (applicants waiting too long at a step) */
  needsAction?: { label: string; count: number }[];
};

export const digestEmpty = (d: DigestData) =>
  !d.completed.length && !d.awaitingCount && !d.noShows.length && !d.expiring.length && !(d.needsAction ?? []).some((r) => r.count > 0);

/** "30 Nov, 5:30 pm (IST)" in the zone. */
const shortWhen = (d: Date, tz: string) => {
  const text = new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d);
  const name = tz === "Asia/Kolkata" ? "IST" : new Intl.DateTimeFormat("en-IN", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? tz;
  return `${text} (${name})`;
};
const score = (r: DigestRow) => (typeof r.score === "number" ? `${r.score}/100` : "not scored yet");

/** Nothing about AI interviews (they are off, or nothing happened): only the Needs action part. */
const aiQuiet = (d: DigestData) => !d.completed.length && !d.awaitingCount && !d.noShows.length && !d.expiring.length && !d.priority?.length;
const waitingTotal = (d: DigestData) => (d.needsAction ?? []).reduce((n, r) => n + r.count, 0);

export function digestSubject(d: DigestData): string {
  if (aiQuiet(d) && waitingTotal(d) > 0) return `HR panel today: ${waitingTotal(d)} applicant${waitingTotal(d) === 1 ? "" : "s"} need action`;
  return `AI interviews today: ${d.completed.length} new, ${d.awaitingCount} awaiting decision${d.expiring.length ? `, ${d.expiring.length} due soon` : ""}`;
}

/** Plain text (also the email body). */
export function digestText(d: DigestData, o: { company: string; panelUrl: string; timeZone?: string; dashboardUrl?: string }): string {
  const tz = safeTimeZone(o.timeZone);
  const section = (title: string, rows: DigestRow[], line: (r: DigestRow) => string) => (rows.length ? [title, ...rows.map((r) => `  - ${line(r)}`), ""] : [`${title} none`, ""]);
  if (aiQuiet(d) && waitingTotal(d) > 0) {
    return [
      `HR panel: daily summary for ${o.company}`,
      "",
      "Needs action in the HR panel:",
      ...(d.needsAction ?? []).filter((r) => r.count > 0).map((r) => `  - ${r.label}: ${r.count}`),
      ...(o.dashboardUrl ? ["", `Open the dashboard: ${o.dashboardUrl}`] : []),
    ].join("\n");
  }
  return [
    `AI interviews: daily summary for ${o.company}`,
    "",
    ...(d.priority?.length ? [`PRIORITY: ${d.priority.length} at or above your "notify HR immediately" score:`, ...d.priority.map((r) => `  - ${r.name} (${r.position}): ${score(r)}`), ""] : []),
    ...section(`New completions in the last 24 hours (${d.completed.length}):`, d.completed, (r) => `${r.name} (${r.position}): ${score(r)}`),
    `Awaiting your decision: ${d.awaitingCount}`,
    ...d.awaiting.map((r) => `  - ${r.name} (${r.position}): ${score(r)}`),
    ...(d.awaitingCount > d.awaiting.length ? [`  … and ${d.awaitingCount - d.awaiting.length} more`] : []),
    "",
    ...section(`No-shows in the last 24 hours (${d.noShows.length}):`, d.noShows, (r) => `${r.name} (${r.position})`),
    ...section(
      `Links closing in the next 24 hours (${d.expiring.length}):`,
      d.expiring,
      (r) => `${r.name} (${r.position}): ${r.status === "interrupted" || r.status === "in_progress" ? "started, not finished" : "not started"}, until ${r.closesAt ? shortWhen(new Date(r.closesAt), tz) : ""}`
    ),
    `Review inbox: ${o.panelUrl}`,
    // Applicants left too long at a step (shortlisted with no interview, on hold for weeks…), so
    // nobody is forgotten between dashboard visits.
    ...((d.needsAction ?? []).some((r) => r.count > 0)
      ? ["", "Needs action in the HR panel:", ...(d.needsAction ?? []).filter((r) => r.count > 0).map((r) => `  - ${r.label}: ${r.count}`), ...(o.dashboardUrl ? [`Open the dashboard: ${o.dashboardUrl}`] : [])]
      : []),
  ].join("\n");
}
