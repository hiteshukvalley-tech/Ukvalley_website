// Company time zone helpers for Round 2 booking (an IANA name; default India
// time). Works for zones with daylight saving time too: the offset is looked
// up for the very moment, not assumed. Pure (no imports), so unit tests and
// client components can load it.

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
const INDIA = new Set(["Asia/Kolkata", "Asia/Calcutta"]);

// Remembered per name: slot lists call it hundreds of times per page.
const validCache = new Map<string, boolean>();

/** True for a time zone this server can use. */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
  const hit = validCache.get(tz);
  if (hit !== undefined) return hit;
  let ok: boolean;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(0);
    ok = true;
  } catch {
    ok = false;
  }
  if (validCache.size > 200) validCache.clear();
  validCache.set(tz, ok);
  return ok;
}

/** The zone to use: the given one when valid, else India time. */
export const tzOr = (tz: unknown): string => (isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE);

const partsCache = new Map<string, Intl.DateTimeFormat>();
function partsFormat(tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (partsCache.size > 50) partsCache.clear();
    partsCache.set(tz, f);
  }
  return f;
}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

/** The wall-clock parts of a moment in the zone. */
export function zonedParts(date: Date | number | string, tz = DEFAULT_TIMEZONE): Parts {
  const out: Record<string, number> = {};
  for (const p of partsFormat(tzOr(tz)).formatToParts(new Date(date))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0;
  return out as Parts;
}

/** Offset of the zone from UTC at that moment, in ms (India: +5:30 = 19 800 000). */
export function tzOffsetMs(date: Date | number, tz = DEFAULT_TIMEZONE): number {
  const d = new Date(date);
  const p = zonedParts(d, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(d.getTime() / 1000) * 1000;
}

const two = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD" of a moment in the zone. */
export function ymdIn(date: Date | number | string, tz = DEFAULT_TIMEZONE): string {
  const p = zonedParts(date, tz);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
}

/** "HH:MM" of a moment in the zone. */
export function hmIn(date: Date | number | string, tz = DEFAULT_TIMEZONE): string {
  const p = zonedParts(date, tz);
  return `${two(p.hour)}:${two(p.minute)}`;
}

/** Minutes since midnight of a moment, in the zone. */
export function minuteOfDay(date: Date | number | string, tz = DEFAULT_TIMEZONE): number {
  const p = zonedParts(date, tz);
  return p.hour * 60 + p.minute;
}

/** The moment of a wall-clock time ("YYYY-MM-DD", "HH:MM[:SS]") in the zone. */
export function zonedTime(ymd: string, hms = "00:00:00", tz = DEFAULT_TIMEZONE): Date {
  const [y, mo, d] = ymd.split("-").map(Number);
  const [h = 0, mi = 0, s = 0] = hms.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  // The offset at the guessed moment, then once more at the corrected one (daylight saving changes).
  let at = wall - tzOffsetMs(wall, tz);
  at = wall - tzOffsetMs(at, tz);
  return new Date(at);
}

/** "YYYY-MM-DD" n days after ymd (calendar days, no time zone involved). */
export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** The weekday key of a "YYYY-MM-DD" date. */
export function weekdayOf(ymd: string): Weekday {
  const [y, m, d] = ymd.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** A real calendar date "YYYY-MM-DD". */
export function validYmd(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** "India time" for India, else the zone's long name ("Greenwich Mean Time") or its IANA name. */
export function tzLabel(tz = DEFAULT_TIMEZONE, at: Date = new Date()): string {
  const zone = tzOr(tz);
  if (INDIA.has(zone)) return "India time";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "long" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value || zone;
  } catch {
    return zone;
  }
}

/** "Wednesday, 18 November 2026 at 11:00 am" style date and time in the zone (en-IN wording). */
export const longDateTime = (d: Date | number | string, tz = DEFAULT_TIMEZONE) =>
  new Date(d).toLocaleString("en-IN", { timeZone: tzOr(tz), weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });

/** "18 Nov 2026, 11:00 AM" in the zone. */
export const shortDateTime = (d: Date | number | string, tz = DEFAULT_TIMEZONE) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: tzOr(tz), day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })
    .format(new Date(d))
    .replace(/\b(am|pm)\b/, (m) => m.toUpperCase());

/** "Mon, 18 Nov" of a "YYYY-MM-DD" date. */
export const dayLabel = (ymd: string, tz = DEFAULT_TIMEZONE) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: tzOr(tz), weekday: "short", day: "numeric", month: "short" }).format(zonedTime(ymd, "12:00:00", tz));

/** "11:00 AM" of a moment in the zone. */
export const timeLabel = (d: Date | number | string, tz = DEFAULT_TIMEZONE) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: tzOr(tz), hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(d)).toUpperCase();
