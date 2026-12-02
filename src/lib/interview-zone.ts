// The time zone of manual (HR-scheduled) interviews. HR types the interview's
// day and time in the company time zone (AI interviews → Settings → Time zone,
// India time when unset); the zone is saved with the interview
// (details.interviewTimeZone), so the interview keeps its real moment even if
// the company zone changes later. Interviews saved before the zone was kept
// were typed in India time. Pure (no server imports), so tests and client code
// can load it.

import { parseZoneLocal, safeTimeZone, zoneDay } from "./ai-interview/types.ts";
import { tzLabel } from "./round2/timezone.ts";

/** The detail key the zone is saved under. */
export const INTERVIEW_ZONE_KEY = "interviewTimeZone";

/** The zone an interview's day and time are in: the saved one, else India time (interviews saved before). */
export const interviewZoneOf = (details?: Record<string, string> | null): string => safeTimeZone(details?.[INTERVIEW_ZONE_KEY]);

/** When an interview starts: its "YYYY-MM-DD" day and "HH:MM" time read in `timeZone`; null when either is missing or invalid. */
export function interviewStart(date: string, time: string, timeZone?: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? "").trim());
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? "").trim());
  if (!d || !t || Number(t[1]) > 23 || Number(t[2]) > 59) return null;
  const check = new Date(`${d[0]}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== d[0]) return null;
  return parseZoneLocal(`${d[0]}T${t[1].padStart(2, "0")}:${t[2]}`, safeTimeZone(timeZone));
}

/** "India time" for India, else the zone's long name ("Greenwich Mean Time"). */
export const zoneName = (timeZone?: string, at?: Date) => tzLabel(safeTimeZone(timeZone), at);

/** "Monday, 24 November 2026 at 11:00 am" in the zone (en-IN wording, as the interview emails). */
export const interviewWhen = (d: Date, timeZone?: string) =>
  d.toLocaleString("en-IN", { timeZone: safeTimeZone(timeZone), weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });

/** Today ("YYYY-MM-DD") in the zone. */
export const todayInZone = (timeZone?: string, now: Date = new Date()) => zoneDay(now, safeTimeZone(timeZone));
