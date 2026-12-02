import { DEFAULT_TIMEZONE, WEEKDAYS, isValidTimeZone, validYmd, type Weekday } from "./timezone.ts";

// Round 2 self-booking (ported from GrowthValley's Careers → Round 2 booking):
// settings, their defaults and checks, labels and small helpers. Pure and
// client-safe (no server imports), so the settings form, the candidate page
// and unit tests use exactly the same rules as the server.

export const DAYS = WEEKDAYS;
export type { Weekday };
export const DAY_NAMES: Record<Weekday, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };

export const MEETINGS = ["google", "interviewer", "none"] as const;
export type MeetingMode = (typeof MEETINGS)[number];

/** Interview lengths HR can choose (minutes). */
export const INTERVIEW_DURATIONS = [15, 30, 45, 60, 90, 120] as const;
export const MAX_INTERVIEWERS = 30;

export type TimeRange = { from: string; to: string };
export type DateHours = { date: string; ranges: TimeRange[] };

export type Interviewer = {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** their own fixed meeting link (Google Meet / Zoom) */
  meetLink: string;
  active: boolean;
  /** job roles (position names) they interview for; empty = every job */
  jobs: string[];
  /** weekdays they take interviews; empty = every day with company hours */
  days: Weekday[];
  daysOff: string[];
  /** dates with their own hours (overrides their weekdays that date) */
  dates: DateHours[];
};

export type EmailText = { subject: string; message: string };

export type Round2Settings = {
  enabled: boolean;
  autoSend: boolean;
  oneAtATime: boolean;
  roundName: string;
  agenda: string;
  slotMinutes: number;
  gapMinutes: number;
  timezone: string;
  week: Record<Weekday, TimeRange[]>;
  startDate: string;
  endDate: string;
  daysAhead: number;
  minNoticeHours: number;
  changeUntilHours: number;
  blockedDates: string[];
  /** special hours on one date instead of that weekday's hours; days off win */
  specialDays: DateHours[];
  linkValidDays: number;
  remindAfterHours: number;
  meeting: MeetingMode;
  interviewers: Interviewer[];
  texts: { invite: EmailText; reminder: EmailText };
};

export const PLACEHOLDERS = ["{name}", "{position}", "{company}", "{round}", "{duration}", "{deadline}", "{timezone}"];

export const DEFAULT_TEXTS: Round2Settings["texts"] = {
  invite: {
    subject: "Choose Your Interview Time: {position} | {company}",
    message:
      "Dear {name},\n\nCongratulations! You have been selected for the {round} for the position of {position} at {company}.\n\nPlease choose a date and time that suits you from the available slots using the button below. The interview is online and takes about {duration}. Please book before {deadline} ({timezone}).",
  },
  reminder: {
    subject: "Reminder: Choose Your Interview Time: {position} | {company}",
    message:
      "Dear {name},\n\nThis is a friendly reminder to choose a time for your {round} for the position of {position} at {company}. Please book before {deadline} ({timezone}) using the button below.",
  },
};

const HOURS: TimeRange[] = [
  { from: "10:00", to: "13:00" },
  { from: "14:00", to: "18:00" },
];

export const DEFAULT_SETTINGS: Round2Settings = {
  enabled: false,
  autoSend: false,
  oneAtATime: false,
  roundName: "Round 2 interview",
  agenda: "",
  slotMinutes: 30,
  gapMinutes: 10,
  timezone: DEFAULT_TIMEZONE,
  week: { sun: [], mon: HOURS, tue: HOURS, wed: HOURS, thu: HOURS, fri: HOURS, sat: [] },
  startDate: "",
  endDate: "",
  daysAhead: 14,
  minNoticeHours: 12,
  changeUntilHours: 6,
  blockedDates: [],
  specialDays: [],
  linkValidDays: 7,
  remindAfterHours: 24,
  meeting: "interviewer",
  interviewers: [],
  texts: DEFAULT_TEXTS,
};

/** A stored value over the defaults, so settings saved before a field existed still work. */
export function mergeSettings(v: Partial<Round2Settings> | null | undefined): Round2Settings {
  const s = v ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    week: { ...DEFAULT_SETTINGS.week, ...(s.week ?? {}) },
    texts: {
      invite: { ...DEFAULT_TEXTS.invite, ...(s.texts?.invite ?? {}) },
      reminder: { ...DEFAULT_TEXTS.reminder, ...(s.texts?.reminder ?? {}) },
    },
    interviewers: Array.isArray(s.interviewers) ? s.interviewers : [],
    blockedDates: Array.isArray(s.blockedDates) ? s.blockedDates : [],
    specialDays: Array.isArray(s.specialDays) ? s.specialDays : [],
  };
}

// --- bookings ---------------------------------------------------------------------------------------------

export const BOOKING_STATUSES = ["invited", "booked", "cancelled", "expired"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  invited: "Link sent, not booked yet",
  booked: "Booked",
  cancelled: "Cancelled",
  expired: "Link expired",
};

/** Tabs of Round 2 bookings, in order. */
export const BOOKING_TABS = [
  ["upcoming", "Upcoming"],
  ["invited", "Not booked yet"],
  ["past", "Past"],
  ["cancelled", "Cancelled"],
  ["expired", "Link expired"],
  ["all", "All"],
] as const;
export type BookingTab = (typeof BOOKING_TABS)[number][0];
export const isBookingTab = (v: unknown): v is BookingTab => typeof v === "string" && BOOKING_TABS.some(([k]) => k === v);

/** Application statuses that end the hiring: a Round 2 link can't be sent or used. */
export const BOOKING_CLOSED_STATUSES = ["rejected", "selected", "offer-issued", "offer-accepted", "offer-declined", "hired", "not-joined"] as const;
export const isClosedStatus = (s: string) => (BOOKING_CLOSED_STATUSES as readonly string[]).includes(s);

/** Statuses HR can pick candidates from in "Send booking links" (default: Shortlisted and Next round). */
export const CANDIDATE_STATUSES = [
  ["shortlisted", "Shortlisted"],
  ["next-round", "Next round"],
  ["reviewing", "Under review"],
  ["new", "New"],
  ["on-hold", "On hold"],
] as const;
export const DEFAULT_CANDIDATE_STATUSES = ["shortlisted", "next-round"];

/** Who is shown as the one who scheduled a self-booked interview. */
export const CANDIDATE_BY = "Candidate (self-booked)";

/** "30 minutes", "1 hour 30 minutes". */
export function durationText(min: number): string {
  const m = Number(min);
  if (!m) return "";
  const h = Math.floor(m / 60);
  const r = m % 60;
  return [h && `${h} hour${h > 1 ? "s" : ""}`, r && `${r} minutes`].filter(Boolean).join(" ");
}

/** Fills {placeholders}; unknown ones stay as they are. */
export const fill = (t: string, v: Record<string, string>) => String(t || "").replace(/\{(\w+)\}/g, (m, k: string) => (v[k] !== undefined ? v[k] : m));

/** A booking link's token: 43 URL-safe characters (256 random bits). Checked before any lookup. */
export const isBookingToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{43}$/.test(t);

/** Job roles are matched by name, ignoring case and extra spaces. */
export const roleKey = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// --- settings checks --------------------------------------------------------------------------------------

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
export const toHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export type FieldErrors = Record<string, string>;

type Body = Record<string, unknown>;
const asObj = (v: unknown): Body => (v && typeof v === "object" && !Array.isArray(v) ? (v as Body) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Checks and cleans the whole settings form. Returns the clean value and every
 * problem at once (field path → message), as GrowthValley does. `newId` makes
 * ids for interviewers that have none.
 */
export function cleanSettings(input: unknown, newId: () => string = () => Math.random().toString(36).slice(2, 12)): { value: Round2Settings; errors: FieldErrors } {
  const body = asObj(input);
  const errors: FieldErrors = {};
  const err = (field: string, message: string) => {
    if (!errors[field]) errors[field] = message;
  };
  const num = (field: string, min: number, max: number, fallback: number) => {
    const raw = body[field];
    const v = raw === undefined || raw === "" || raw === null ? fallback : Number(raw);
    if (!Number.isInteger(v) || v < min || v > max) err(field, `Enter a whole number from ${min} to ${max}.`);
    return v;
  };
  const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
  const bool = (field: string) => {
    const v = body[field];
    if (v === true || v === "true" || v === 1 || v === "1" || v === "on") return true;
    if (v === false || v === "false" || v === 0 || v === "0" || v === undefined || v === null || v === "") return false;
    err(field, "Choose on or off.");
    return false;
  };

  const out: Round2Settings = {
    ...DEFAULT_SETTINGS,
    enabled: bool("enabled"),
    autoSend: bool("autoSend"),
    oneAtATime: bool("oneAtATime"),
    roundName: text(body.roundName, 100) || DEFAULT_SETTINGS.roundName,
    agenda: text(body.agenda, 500),
    slotMinutes: Number(body.slotMinutes ?? DEFAULT_SETTINGS.slotMinutes),
    gapMinutes: num("gapMinutes", 0, 120, DEFAULT_SETTINGS.gapMinutes),
    timezone: String(body.timezone || DEFAULT_TIMEZONE).trim(),
    daysAhead: num("daysAhead", 1, 90, DEFAULT_SETTINGS.daysAhead),
    minNoticeHours: num("minNoticeHours", 0, 168, DEFAULT_SETTINGS.minNoticeHours),
    changeUntilHours: num("changeUntilHours", 0, 168, DEFAULT_SETTINGS.changeUntilHours),
    linkValidDays: num("linkValidDays", 1, 60, DEFAULT_SETTINGS.linkValidDays),
    remindAfterHours: num("remindAfterHours", 0, 168, DEFAULT_SETTINGS.remindAfterHours),
    meeting: (MEETINGS as readonly string[]).includes(String(body.meeting)) ? (body.meeting as MeetingMode) : DEFAULT_SETTINGS.meeting,
    startDate: text(body.startDate, 10),
    endDate: text(body.endDate, 10),
  };
  if (!(INTERVIEW_DURATIONS as readonly number[]).includes(out.slotMinutes)) err("slotMinutes", `Choose one of: ${INTERVIEW_DURATIONS.join(", ")} minutes.`);
  if (!isValidTimeZone(out.timezone)) err("timezone", "Choose a time zone from the list.");
  for (const f of ["startDate", "endDate"] as const) if (out[f] && !validYmd(out[f])) err(f, "Choose a date or leave it empty.");
  if (out.startDate && out.endDate && out.endDate < out.startDate) err("endDate", "The last day must be on or after the first day.");

  // Time ranges of one day: up to 6, each "from" before "to", not overlapping.
  const cleanRanges = (value: unknown, field: string): TimeRange[] => {
    const list = asArr(value);
    if (list.length > 6) err(field, "Up to 6 time ranges a day.");
    const ranges = list.slice(0, 6).map((r) => ({ from: String(asObj(r).from ?? "").trim(), to: String(asObj(r).to ?? "").trim() }));
    ranges.forEach((r, i) => {
      if (!HM.test(r.from) || !HM.test(r.to)) err(`${field}.${i}`, "Use times like 10:00 and 13:00.");
      else if (toMin(r.to) <= toMin(r.from)) err(`${field}.${i}`, "The end must be after the start.");
    });
    const sorted = ranges.filter((r) => HM.test(r.from) && HM.test(r.to) && toMin(r.to) > toMin(r.from)).sort((a, b) => toMin(a.from) - toMin(b.from));
    for (let i = 1; i < sorted.length; i++) if (toMin(sorted[i].from) < toMin(sorted[i - 1].to)) err(field, "Time ranges of a day must not overlap.");
    return sorted;
  };
  // A list of dates (days off): valid, no repeats, sorted.
  const cleanDates = (value: unknown, field: string, max: number): string[] => {
    const dates = asArr(value);
    if (dates.length > max) err(field, `Up to ${max} days.`);
    return [...new Set(dates.slice(0, max).map((s) => String(s).trim()))]
      .filter((s) => {
        if (validYmd(s)) return true;
        err(field, `"${s}" is not a date.`);
        return false;
      })
      .sort();
  };
  // Dates with their own hours, one entry per date, at least one range each.
  const cleanDateHours = (value: unknown, field: string, max: number, off: Set<string>, offText: string): DateHours[] => {
    const list = asArr(value);
    if (list.length > max) err(field, `Up to ${max} dates with their own hours.`);
    const seen = new Set<string>();
    return list
      .slice(0, max)
      .map((x, i) => {
        const o = asObj(x);
        const date = String(o.date ?? "").trim();
        if (!validYmd(date)) err(`${field}.${i}.date`, "Choose a date.");
        else if (seen.has(date)) err(`${field}.${i}.date`, "This date is listed twice.");
        else if (off.has(date)) err(`${field}.${i}.date`, offText);
        seen.add(date);
        const ranges = cleanRanges(o.ranges, `${field}.${i}.ranges`);
        if (!asArr(o.ranges).length) err(`${field}.${i}.ranges`, "Add the hours of this date (for no interviews that day, add it as a day off instead).");
        return { date, ranges };
      })
      .filter((x) => validYmd(x.date))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  };

  const week = asObj(body.week);
  out.week = Object.fromEntries(DAYS.map((d) => [d, cleanRanges(week[d], `week.${d}`)])) as Record<Weekday, TimeRange[]>;
  out.blockedDates = cleanDates(body.blockedDates, "blockedDates", 200);
  out.specialDays = cleanDateHours(body.specialDays, "specialDays", 100, new Set(out.blockedDates), "This date is also a day off: remove it from one of the two lists.");

  const list = asArr(body.interviewers);
  if (list.length > MAX_INTERVIEWERS) err("interviewers", `Up to ${MAX_INTERVIEWERS} interviewers.`);
  const seenEmails = new Set<string>();
  const seenIds = new Set<string>();
  out.interviewers = list.slice(0, MAX_INTERVIEWERS).map((raw, i) => {
    const p = asObj(raw);
    const f = (k: string) => `interviewers.${i}.${k}`;
    let id = String(p.id ?? "").trim();
    if (!/^[a-z0-9]{6,16}$/.test(id) || seenIds.has(id)) id = newId();
    seenIds.add(id);
    const name = text(p.name, 100);
    const email = text(p.email, 200).toLowerCase();
    const phone = text(p.phone, 30);
    const meetLink = text(p.meetLink, 300);
    if (!name) err(f("name"), "Enter the interviewer’s name.");
    if (!EMAIL.test(email)) err(f("email"), "Enter a valid email address.");
    else if (seenEmails.has(email)) err(f("email"), "This interviewer is listed twice.");
    seenEmails.add(email);
    if (meetLink && !/^https:\/\/[^\s]+$/i.test(meetLink)) err(f("meetLink"), "Use a full link that starts with https://");
    const jobSeen = new Set<string>();
    const jobs = asArr(p.jobs)
      .map((j) => String(j).replace(/\s+/g, " ").trim().slice(0, 100))
      .filter((j) => j && !jobSeen.has(roleKey(j)) && jobSeen.add(roleKey(j)))
      .slice(0, 200);
    const days = new Set(asArr(p.days).map(String));
    const daysOff = cleanDates(p.daysOff, f("daysOff"), 200);
    const dates = cleanDateHours(p.dates, f("dates"), 100, new Set(daysOff), "This date is also a day off of this interviewer: remove it from one of the two lists.");
    return { id, name, email, phone, meetLink, active: p.active !== false && p.active !== "false", jobs, days: DAYS.filter((d) => days.has(d)), daysOff, dates };
  });

  const texts = asObj(body.texts);
  out.texts = { invite: { ...DEFAULT_TEXTS.invite }, reminder: { ...DEFAULT_TEXTS.reminder } };
  for (const t of ["invite", "reminder"] as const) {
    const o = asObj(texts[t]);
    const subject = text(o.subject, 200);
    const message = String(o.message ?? "").trim().slice(0, 4000);
    out.texts[t] = { subject: subject || DEFAULT_TEXTS[t].subject, message: message || DEFAULT_TEXTS[t].message };
  }

  if (out.enabled) {
    if (!out.interviewers.some((p) => p.active)) err("interviewers", "Add at least one active interviewer before turning booking on.");
    if (!DAYS.some((d) => out.week[d].length)) err("week", "Add the hours of at least one day before turning booking on.");
    if (out.meeting === "interviewer" && out.interviewers.some((p) => p.active && !p.meetLink)) {
      err("meeting", "With “Each interviewer’s own meeting link”, every active interviewer needs a meeting link (or choose Google Meet).");
    }
  }
  return { value: out, errors };
}

/** One line of the Round 2 setup checklist on the bookings page (QA #37). */
export type SetupItem = { key: "interviewers" | "hours" | "meeting" | "enabled"; label: string; done: boolean };

/**
 * What still has to be set up before candidates can book a Round 2 interview, in order:
 * an active interviewer, booking hours, meeting links (when each interviewer brings their own),
 * then booking switched on. Every item done: nothing to show.
 */
export function round2Setup(s: Pick<Round2Settings, "enabled" | "interviewers" | "week" | "meeting">): SetupItem[] {
  const active = s.interviewers.filter((p) => p.active);
  return [
    { key: "interviewers", label: active.length ? `${active.length} active interviewer${active.length === 1 ? "" : "s"}` : "No interviewers: add at least one active interviewer", done: active.length > 0 },
    { key: "hours", label: DAYS.some((d) => s.week[d]?.length) ? "Booking hours set" : "No booking hours: add the hours of at least one day", done: DAYS.some((d) => s.week[d]?.length) },
    ...(s.meeting === "interviewer" && active.length
      ? [{ key: "meeting" as const, label: active.some((p) => !p.meetLink) ? "Some interviewers have no meeting link" : "Meeting links set", done: active.every((p) => !!p.meetLink) }]
      : []),
    { key: "enabled", label: s.enabled ? "Booking is on" : "Booking is off: turn it on to send booking links", done: s.enabled },
  ];
}
