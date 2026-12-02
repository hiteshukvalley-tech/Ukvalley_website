// Interview calendar files (iCalendar, RFC 5545) with several attendees and
// reminders, for interview-calendar.ts. Pure (unit-tested).


const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsParam = (s: string) => `"${String(s ?? "").replace(/["\r\n]/g, "'")}"`;
const icsMail = (s: string) => s.replace(/[^\w.!#$%&'*+/=?^`{|}~@-]/g, "");

/** Folds lines longer than 75 octets (never inside a UTF-8 character). */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + (start === 0 ? 75 : 74), bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
  }
  return parts.join("\r\n ");
}

const ALARMS: [string, string][] = [["-P1D", "in 1 day"], ["-PT1H", "in 1 hour"], ["-PT15M", "in 15 minutes"]];

/** One calendar event as .ics text, with several attendees. Pure. */
export function buildInterviewIcs(e: {
  method: "REQUEST" | "CANCEL";
  uid: string;
  sequence: number;
  start: Date;
  minutes: number;
  summary: string;
  description: string;
  location: string;
  url?: string;
  organizer: { name: string; email: string };
  attendees: { name: string; email: string }[];
}): string {
  const end = new Date(e.start.getTime() + e.minutes * 60_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Ukvalley//Careers//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${e.method}`,
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `SEQUENCE:${e.sequence}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(e.start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(e.summary)}`,
    ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    `ORGANIZER;CN=${icsParam(e.organizer.name)}:mailto:${icsMail(e.organizer.email)}`,
    ...e.attendees.map((a) => `ATTENDEE;CN=${icsParam(a.name || a.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${icsMail(a.email)}`),
    `STATUS:${e.method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    ...(e.method === "CANCEL"
      ? []
      : ALARMS.flatMap(([trigger, label]) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(`${e.summary} ${label}`)}`, `TRIGGER:${trigger}`, "END:VALARM"])),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

