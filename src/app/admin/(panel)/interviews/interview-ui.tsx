import Link from "@/components/site/intent-link";
import type { ReactNode } from "react";
import { Ban, Bell, CalendarCheck, CalendarClock, Clock, ExternalLink, Mail, MapPin, Phone, Repeat, UserRound, Users, Video } from "lucide-react";
import { isInterviewStatus } from "@/lib/applications-validation";
import { durationLabel } from "@/lib/interview-team";
import type { Interview } from "@/lib/interviews-store";
import { isIsoDate } from "@/lib/careers-shared";
import { ApplicationStatusBadge } from "../applications/application-ui";

/** The day `n` days after `iso` (YYYY-MM-DD; n may be negative). */
export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "03:30 PM" from HH:MM; "" stays "". */
export function formatInterviewTime(v: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return v;
  const h = Number(m[1]);
  return `${String(((h + 11) % 12) + 1).padStart(2, "0")}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** "Monday, 12 Oct 2026". Formatted in UTC so server and browser agree. */
export function formatInterviewDay(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  return new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`)
  );
}

/** "Today" / "Tomorrow" / "Yesterday", or "" for any other day. */
export function relativeDay(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  if (iso === addDays(today, -1)) return "Yesterday";
  return "";
}

const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);

/** One interview: time, candidate, role, mode and venue, with a link to the application, and (optionally) its Reschedule / Cancel buttons. */
export function InterviewRow({ interview: i, compact = false, actions }: { interview: Interview; compact?: boolean; actions?: ReactNode }) {
  // Cancelled by HR, or the applicant was not selected: shown faded.
  const cancelled = i.cancelled || i.status === "rejected";
  return (
    // Only the details fade when cancelled; the buttons stay at full strength.
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start">
      <div className={`flex w-28 shrink-0 items-center gap-1.5 font-heading text-sm font-semibold text-uk-heading ${cancelled ? "opacity-60" : ""}`}>
        <Clock className="h-4 w-4 text-uk-blue" />
        {i.time ? <span className={i.cancelled ? "line-through" : undefined}>{formatInterviewTime(i.time)}</span> : <span className="font-normal text-uk-muted">No time set</span>}
      </div>
      <div className={`min-w-0 flex-1 ${cancelled ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/applications/${i.applicationId}`} className="font-semibold text-uk-heading hover:text-uk-blue">
            {i.name}
          </Link>
          <ApplicationStatusBadge status={i.status} />
          {i.cancelled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              <Ban className="h-3 w-3" /> Interview cancelled
            </span>
          )}
          {(i.rescheduled || i.status === "rescheduled") && !i.cancelled && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <Repeat className="h-3 w-3" /> Rescheduled
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm text-uk-body">{i.position}</p>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-uk-muted">
          {i.mode && (
            <span className="inline-flex items-center gap-1">
              <Video className="h-3.5 w-3.5" /> {i.mode}
            </span>
          )}
          {i.venue &&
            (isUrl(i.venue) ? (
              <a href={i.venue} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-uk-blue hover:text-uk-blue-bright">
                <ExternalLink className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{i.venue}</span>
              </a>
            ) : (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" /> {i.venue}
              </span>
            ))}
          {!compact && (
            <>
              {i.phone && (
                <a href={`tel:${i.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 hover:text-uk-heading">
                  <Phone className="h-3.5 w-3.5" /> {i.phone}
                </a>
              )}
              <a href={`mailto:${i.email}`} className="inline-flex items-center gap-1 hover:text-uk-heading">
                <Mail className="h-3.5 w-3.5" /> {i.email}
              </a>
            </>
          )}
        </div>
        {!compact && i.agenda && <p className="mt-1.5 whitespace-pre-line text-xs text-uk-muted">Agenda: {i.agenda}</p>}
        {i.cancelled && i.cancelReason && <p className="mt-1.5 text-xs text-uk-muted">Cancelled: {i.cancelReason}</p>}
        {!compact && i.history && <InterviewDetails interview={i} />}
      </div>
      {actions}
    </li>
  );
}

const stamp = (d: Date | string) =>
  new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const HISTORY_LABEL = { scheduled: "Scheduled", rescheduled: "Rescheduled", updated: "Updated", interviewers: "Interviewers changed", cancelled: "Cancelled" } as const;

/** "2026-10-12 15:30" → "12 Oct 2026, 03:30 PM". */
function whenLabel(v: string) {
  const [d, t] = v.split(" ");
  return [isIsoDate(d ?? "") ? formatInterviewDay(d).replace(/^\w+, /, "") : d, t ? formatInterviewTime(t) : ""].filter(Boolean).join(", ");
}

/**
 * Everything about one interview (as GrowthValley's Daily interviews): the
 * interviewers (with "In calendar"), length and round, the candidate's
 * details, the calendar invites and reminders, and every change.
 */
export function InterviewDetails({ interview: i }: { interview: Interview }) {
  const invited = new Set(i.calendar.invited);
  const history = [...i.history].reverse();
  const c = i.candidate;
  const reminderOff = i.cancelled || !isInterviewStatus(i.status);
  return (
    <div className="mt-3 grid gap-3 rounded-lg border border-uk-line bg-uk-surface-2/60 p-3 text-xs text-uk-body md:grid-cols-2">
      <div>
        <p className="mb-1.5 flex flex-wrap items-center gap-1.5 font-semibold text-uk-heading">
          <Users className="h-3.5 w-3.5" /> Interviewer{i.interviewers.length === 1 ? "" : "s"}
          <span className="font-normal text-uk-muted">· {durationLabel(i.duration)}</span>
          {i.round && <span className="font-normal text-uk-muted">· {i.round}</span>}
        </p>
        {i.interviewers.length ? (
          <ul className="space-y-1.5">
            {i.interviewers.map((p) => {
              const inCal = invited.has(p.email.toLowerCase());
              return (
                <li key={p.email || p.name} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span className="font-medium text-uk-heading">{p.name}</span>
                  {p.email && <a href={`mailto:${p.email}`} className="inline-flex items-center gap-1 hover:text-uk-heading"><Mail className="h-3 w-3" /> {p.email}</a>}
                  {p.phone && <a href={`tel:${p.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 hover:text-uk-heading"><Phone className="h-3 w-3" /> {p.phone}</a>}
                  <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${inCal ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-uk-surface-3 text-uk-muted"}`}>
                    {inCal ? <CalendarCheck className="h-3 w-3" /> : <CalendarClock className="h-3 w-3" />}
                    {inCal ? "In calendar" : "Not invited yet"}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-uk-muted">No interviewer added yet. Use Reschedule (or the application page) to add one.</p>
        )}
        {i.calendar.lastResult && i.calendar.lastResult !== "sent" && (
          <p className="mt-1.5 text-destructive">
            Last calendar invite {i.calendar.lastResult === "partial" ? "partly failed" : "failed"}{i.calendar.lastError ? `: ${i.calendar.lastError}` : ""}
          </p>
        )}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-uk-muted">
          <span className="inline-flex items-center gap-1"><Bell className="h-3 w-3" /> Reminders:</span>
          {reminderOff ? (
            <span>off ({i.cancelled ? "interview cancelled" : "no longer an interview status"}){i.reminders.day || i.reminders.hour ? " · earlier reminders were sent" : ""}</span>
          ) : (
            <>
              <span>1 day before {i.reminders.day ? `sent ${stamp(i.reminders.day)}` : "pending"}</span>
              <span>1 hour before {i.reminders.hour ? `sent ${stamp(i.reminders.hour)}` : "pending"}</span>
            </>
          )}
        </p>
      </div>
      <div>
        <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-uk-heading"><UserRound className="h-3.5 w-3.5" /> Candidate</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className="text-uk-muted">Position</dt><dd>{i.position}</dd>
          {c.experience && (<><dt className="text-uk-muted">Experience</dt><dd>{c.experience}</dd></>)}
          {c.location && (<><dt className="text-uk-muted">Location</dt><dd>{c.location}</dd></>)}
          {c.currentCompany && (<><dt className="text-uk-muted">Company</dt><dd>{c.currentCompany}</dd></>)}
          {c.noticePeriod && (<><dt className="text-uk-muted">Notice period</dt><dd>{c.noticePeriod}</dd></>)}
          {c.expectedSalary && (<><dt className="text-uk-muted">Expected salary</dt><dd>{c.expectedSalary}</dd></>)}
          {c.portfolio && (
            <>
              <dt className="text-uk-muted">Links</dt>
              <dd className="min-w-0 truncate">
                <a href={c.portfolio} target="_blank" rel="noopener noreferrer" className="text-uk-blue hover:underline">{c.portfolio.replace(/^https?:\/\/(www\.)?/, "")}</a>
              </dd>
            </>
          )}
          {c.appliedAt && (<><dt className="text-uk-muted">Applied</dt><dd>{new Date(c.appliedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</dd></>)}
        </dl>
      </div>
      {history.length > 0 && (
        <details className="md:col-span-2">
          <summary className="cursor-pointer font-semibold text-uk-heading">History ({history.length})</summary>
          <ol className="mt-1.5 space-y-1 border-l border-uk-line pl-3">
            {history.map((h, k) => (
              <li key={k}>
                <span className="font-medium text-uk-heading">{HISTORY_LABEL[h.kind]}</span>
                {h.when && <> · {whenLabel(h.when)}</>}
                {h.previousWhen && <span className="text-uk-muted"> (was {whenLabel(h.previousWhen)})</span>}
                {h.mode && <> · {h.mode}</>}
                {h.interviewers && <> · with {h.interviewers}</>}
                {h.reason && <span className="text-uk-muted"> · Reason: {h.reason}</span>}
                {h.kind !== "cancelled" && !h.emailed && <span className="text-uk-muted"> · applicant not emailed</span>}
                <span className="text-uk-muted"> · {h.by ? `by ${h.by}, ` : ""}{stamp(h.at)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
