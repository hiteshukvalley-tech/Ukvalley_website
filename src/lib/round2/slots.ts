import { DAY_NAMES, roleKey, toHm, toMin, type Interviewer, type Round2Settings, type TimeRange } from "./shared.ts";
import { addDays, dayLabel, minuteOfDay, timeLabel, tzOr, weekdayOf, ymdIn, zonedTime } from "./timezone.ts";
import { interviewersOf } from "../interview-team.ts";

// Free interview times for Round 2 self-booking. Pure (no database): the
// server passes in the busy times it read, so the same rules are unit-tested.
//
// A time is free when at least one interviewer for that job is available then
// by their own availability and has no booking and no other interview then
// (the break between interviews included). With "Only one candidate at any
// time", a time is free only when nobody (any interviewer, any job) has an
// interview then.

export type Busy = { byId: Map<string, [number, number][]>; all: [number, number][] };
export type Start = { day: string; start: Date; min: number };
export type FreeSlot = { day: string; start: Date; end: Date; freeIds: string[] };

/**
 * The booking interviewers (ids) on an interview HR set on an application:
 * every interviewer in its list (details.interviewers), or the older single
 * interviewerEmail, matched by email.
 */
export function interviewerIdsOn(details: Record<string, string> | undefined, people: Pick<Interviewer, "id" | "email">[]): string[] {
  const byEmail = new Map(people.map((p) => [p.email.trim().toLowerCase(), p.id]));
  return [...new Set(interviewersOf(details).map((p) => byEmail.get(p.email.trim().toLowerCase())).filter((v): v is string => !!v))];
}

/** A job as interviewers are matched to it: its id (careers slug) and its title (the application's position). */
export type JobRef = { id?: string | null; title?: string | null };

/**
 * True when an interviewer's job entry is this job: by job id (as GrowthValley,
 * so renaming a role keeps it), or by name for entries saved before job ids.
 */
export const jobMatches = (entry: string, job: JobRef) =>
  (!!job.id && entry === job.id) || (!!job.title && roleKey(entry) === roleKey(job.title));

/** The interviewers who take interviews for this job (active; no jobs listed = every job). A string is the job title. */
export const interviewersFor = (s: Round2Settings, job: JobRef | string | null | undefined) => {
  const ref: JobRef = typeof job === "string" ? { title: job } : job ?? {};
  const any = !!ref.id || !!ref.title;
  return s.interviewers.filter((p) => p.active !== false && (!p.jobs?.length || (any && p.jobs.some((j) => jobMatches(j, ref)))));
};

/**
 * Old entries (a role name) as job ids, when a job of that name exists ("migrate
 * on read"); ids and unknown names stay. Returns the same object when nothing changed.
 */
export function withJobIds(s: Round2Settings, jobs: { id: string; title: string }[]): Round2Settings {
  const ids = new Set(jobs.map((j) => j.id));
  let changed = false;
  const interviewers = s.interviewers.map((p) => {
    if (!p.jobs?.length) return p;
    const next = [...new Set(p.jobs.map((j) => (ids.has(j) ? j : jobs.find((x) => roleKey(x.title) === roleKey(j))?.id ?? j)))];
    if (next.length === p.jobs.length && next.every((j, i) => j === p.jobs[i])) return p;
    changed = true;
    return { ...p, jobs: next };
  });
  return changed ? { ...s, interviewers } : s;
}

/** The company's interview hours on one date: none on a day off, a special date's own hours, else the weekday's. */
export function hoursOn(s: Round2Settings, day: string): TimeRange[] {
  if ((s.blockedDates || []).includes(day)) return [];
  const special = (s.specialDays || []).find((x) => x.date === day);
  return special ? special.ranges : s.week[weekdayOf(day)] || [];
}

const inRanges = (ranges: TimeRange[], from: number, to: number) => ranges.some((r) => from >= toMin(r.from) && to <= toMin(r.to));

/** Every possible start time from now on (before bookings are taken off), in order. */
export function possibleStarts(s: Round2Settings, now = Date.now()): Start[] {
  const tz = tzOr(s.timezone);
  const today = ymdIn(now, tz);
  const first = s.startDate && s.startDate > today ? s.startDate : today;
  // "Days ahead" counts from the first day candidates may book (a later start date moves the window).
  const byAhead = addDays(first, s.daysAhead);
  const last = s.endDate && s.endDate < byAhead ? s.endDate : byAhead;
  const earliest = now + s.minNoticeHours * 3_600_000;
  const step = s.slotMinutes + s.gapMinutes;
  const out: Start[] = [];
  if (step <= 0) return out;
  for (let day = first; day <= last; day = addDays(day, 1)) {
    for (const r of hoursOn(s, day)) {
      for (let m = toMin(r.from); m + s.slotMinutes <= toMin(r.to); m += step) {
        const start = zonedTime(day, `${toHm(m)}:00`, tz);
        if (start.getTime() >= earliest) out.push({ day, start, min: m });
      }
    }
  }
  return out;
}

/**
 * Whether an interviewer is free on `day` from minute `from` to `to` by their
 * own availability: not on a day off; on a date with their own hours only
 * inside those; else only on their weekdays (none chosen = every day).
 */
export function personAvailable(p: Interviewer, day: string, from: number, to: number): boolean {
  if (p.active === false) return false;
  if ((p.daysOff || []).includes(day)) return false;
  const own = (p.dates || []).find((x) => x.date === day);
  if (own) return inRanges(own.ranges, from, to);
  return !p.days?.length || p.days.includes(weekdayOf(day));
}

/** Why an interviewer is not free then, for HR (or "" when free). */
export function unavailableReason(p: Interviewer | undefined, day: string, from: number, to: number): string {
  if (!p) return "The interviewer was removed from the booking settings.";
  if (p.active === false) return `${p.name} is switched off in the booking settings.`;
  if ((p.daysOff || []).includes(day)) return `${p.name} now has this day off.`;
  const own = (p.dates || []).find((x) => x.date === day);
  if (own) return inRanges(own.ranges, from, to) ? "" : `${p.name} is free only ${own.ranges.map((r) => `${r.from}–${r.to}`).join(", ")} that day.`;
  if (p.days?.length && !p.days.includes(weekdayOf(day))) return `${p.name} no longer takes interviews on ${DAY_NAMES[weekdayOf(day)]}s.`;
  return "";
}

/** True when [st, en] keeps `gap` ms away from every busy time. */
export const isFree = (list: [number, number][] | undefined, st: number, en: number, gap: number) => !(list ?? []).some(([a, b]) => st < b + gap && en + gap > a);

/** Free times from the possible starts and the busy times of the interviewers. */
export function freeSlots(s: Round2Settings, people: Interviewer[], starts: Start[], busy: Busy): FreeSlot[] {
  const len = s.slotMinutes * 60_000;
  const gap = s.gapMinutes * 60_000;
  const out: FreeSlot[] = [];
  for (const { day, start, min } of starts) {
    const st = start.getTime();
    if (s.oneAtATime && !isFree(busy.all, st, st + len, gap)) continue;
    const freeIds = people.filter((p) => personAvailable(p, day, min, min + s.slotMinutes) && isFree(busy.byId.get(p.id), st, st + len, gap)).map((p) => p.id);
    if (freeIds.length) out.push({ day, start, end: new Date(st + len), freeIds });
  }
  return out;
}

/** Free times grouped by day, as the candidate's page shows them. */
export function groupByDay(slots: FreeSlot[], tz: string): { day: string; label: string; times: { start: string; label: string }[] }[] {
  const days: { day: string; label: string; times: { start: string; label: string }[] }[] = [];
  for (const sl of slots) {
    let d = days[days.length - 1];
    if (!d || d.day !== sl.day) days.push((d = { day: sl.day, label: dayLabel(sl.day, tz), times: [] }));
    d.times.push({ start: sl.start.toISOString(), label: timeLabel(sl.start, tz) });
  }
  return days;
}

/** The least busy free interviewer that day first (ties: random), so interviews are shared out. */
export function interviewerOrder(freeIds: string[], loads: Map<string, number>, random: () => number = Math.random): string[] {
  return freeIds
    .map((id) => ({ id, n: loads.get(id) ?? 0, r: random() }))
    .sort((a, z) => a.n - z.n || a.r - z.r)
    .map((x) => x.id);
}

/**
 * Why a booked interview no longer fits the availability (after HR changed
 * it): "" when it still fits.
 */
export function conflictReason(s: Round2Settings, b: { start: Date; end?: Date | null; interviewerId?: string }): string {
  const tz = tzOr(s.timezone);
  const day = ymdIn(b.start, tz);
  const from = minuteOfDay(b.start, tz);
  const to = from + Math.max(1, Math.round((new Date(b.end ?? b.start).getTime() - new Date(b.start).getTime()) / 60_000));
  if ((s.blockedDates || []).includes(day)) return "This day is now a day off.";
  if (!inRanges(hoursOn(s, day), from, to)) return "This time is now outside the interview hours of that day.";
  return unavailableReason(s.interviewers.find((p) => p.id === b.interviewerId), day, from, to);
}

// --- link and booking state -------------------------------------------------------------------------------

type State = { status: string; expiresAt?: Date | null; start?: Date | null; end?: Date | null };

/** An invitation whose link has passed its end date (still "invited" in the database until the check runs). */
export const linkExpired = (b: State, now = Date.now()) => b.status === "invited" && !!b.expiresAt && new Date(b.expiresAt).getTime() < now;

/** The status to show: "expired" for an invitation past its end date. */
export const shownStatus = (b: State, now = Date.now()) => (linkExpired(b, now) ? "expired" : b.status);

/** Until when the candidate may move or cancel a booking. */
export const changeUntil = (b: State, changeUntilHours: number) => (b.start ? new Date(new Date(b.start).getTime() - changeUntilHours * 3_600_000) : null);

export const canChange = (b: State, changeUntilHours: number, now = Date.now()) =>
  b.status === "booked" && !!b.start && now < (changeUntil(b, changeUntilHours) as Date).getTime();

/** Bookings saved without an end count as over 6 hours after the start. */
export const OLD_START_MS = 6 * 3_600_000;

/** A booked time that is over. */
export const isOver = (b: State, now = Date.now()) =>
  b.end ? new Date(b.end).getTime() < now : b.start ? new Date(b.start).getTime() < now - OLD_START_MS : false;

/**
 * "Only one candidate at any time" when HR sets an interview by hand: the
 * first busy time (another candidate's interview) that overlaps it, gap
 * included, or null.
 */
export function clashWith<T extends { start: number; end: number }>(items: T[], st: number, en: number, gapMs: number): T | null {
  return items.find((x) => st < x.end + gapMs && en + gapMs > x.start) ?? null;
}
