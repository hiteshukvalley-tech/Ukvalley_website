import Link from "@/components/site/intent-link";
import { CalendarClock, CalendarDays, CircleAlert, Search } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { listInterviews, type Interview } from "@/lib/interviews-store";
import { formatPostedDate, isIsoDate } from "@/lib/careers-shared";
import { companyInterviewZone } from "@/lib/interview-calendar";
import { todayInZone, zoneName } from "@/lib/interview-zone";
import { addDays, formatInterviewDay, InterviewRow, relativeDay } from "./interview-ui";
import { InterviewActions } from "./interview-actions";
import { needsAction } from "@/lib/needs-action";
import { needsActionHref } from "@/lib/needs-action-rules";

export const metadata = { title: "Daily interviews" };
export const dynamic = "force-dynamic";

const PATH = "/admin/interviews";

/** Quick ranges, as [first day, last day] offsets from today. */
const RANGES = {
  // The default (QA #42): this week's interviews, including the ones earlier in the week that may
  // still need a result, not only the ones still to come.
  around: { label: "Past 7 + next 7 days", days: [-7, 7] },
  yesterday: { label: "Yesterday", days: [-1, -1] },
  today: { label: "Today", days: [0, 0] },
  tomorrow: { label: "Tomorrow", days: [1, 1] },
  week: { label: "Next 7 days", days: [0, 6] },
  month: { label: "Next 30 days", days: [0, 29] },
  past: { label: "Past 7 days", days: [-7, -1] },
} as const;
type RangeKey = keyof typeof RANGES;
const DEFAULT_RANGE: RangeKey = "around";
const isRange = (v: unknown): v is RangeKey => typeof v === "string" && v in RANGES;

/** Longest custom range, so one page never reads years of interviews. */
const MAX_DAYS = 366;

type Props = { searchParams: Promise<{ range?: string; from?: string; to?: string; q?: string }> };

/** The days to show: a quick range, or custom dates (from / to), else the past and next 7 days. */
function readDays(sp: { range?: string; from?: string; to?: string }, today: string) {
  if (!isRange(sp.range) && sp.from && isIsoDate(sp.from)) {
    let to = sp.to && isIsoDate(sp.to) && sp.to >= sp.from ? sp.to : sp.from;
    if (to > addDays(sp.from, MAX_DAYS - 1)) to = addDays(sp.from, MAX_DAYS - 1);
    return { range: null, from: sp.from, to };
  }
  const range: RangeKey = isRange(sp.range) ? sp.range : DEFAULT_RANGE;
  const [a, b] = RANGES[range].days;
  return { range, from: addDays(today, a), to: addDays(today, b) };
}

const href = (params: Record<string, string>) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return s ? `${PATH}?${s}` : PATH;
};

/**
 * Interviews day by day: every applicant HR gave an interview date
 * (Applications → applicant → Interview Scheduled → email), grouped by the day of
 * the interview and sorted by time. A rescheduled interview shows on its new day.
 */
export default async function InterviewsPage({ searchParams }: Props) {
  await requireAdmin("applications");
  const sp = await searchParams;
  // Days and times are in the company time zone (AI interviews → Settings → Time zone).
  const zone = await companyInterviewZone();
  const today = todayInZone(zone);
  const q = (sp.q ?? "").trim();
  const { range, from, to } = readDays(sp, today);
  const [{ items, dbError }, overdue] = await Promise.all([
    listInterviews({ from, to, q }),
    // Interviews whose time passed with no result yet (Dashboard → Needs action), listed here too (QA #42).
    needsAction().then((n) => n.rules.find((r) => r.key === "interview_done") ?? null, () => null),
  ]);
  const waiting = overdue?.count ?? 0;

  const byDay = new Map<string, Interview[]>();
  for (const i of items) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  // Interviews that will not happen: cancelled, or the applicant was not selected.
  const cancelledCount = items.filter((i) => i.cancelled).length;
  const rejectedCount = items.filter((i) => i.status === "rejected" && !i.cancelled).length;
  const notGoing = [cancelledCount && `${cancelledCount} cancelled`, rejectedCount && `${rejectedCount} with rejected applicants`].filter(Boolean).join(", ");
  const rangeText = from === to ? formatPostedDate(from) : `${formatPostedDate(from)} – ${formatPostedDate(to)}`;

  return (
    <>
      <PageHeader
        title="Daily interviews"
        crumbs={[{ label: "Round 2 interviews", href: "/admin/bookings" }, { label: "Daily interviews" }]}
        description={`Interviews scheduled with applicants, day by day (${zoneName(zone)}). An interview is added here when you set an applicant to Interview Scheduled and send the email with the interview date.`}
      />

      {waiting > 0 && (
        <p role="status" data-testid="overdue-interviews" className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <CircleAlert className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">{waiting} {waiting === 1 ? "interview has" : "interviews have"} passed with no result yet: set the outcome (Next round, Selected, Rejected or Not appeared).</span>
          <Link href={needsActionHref("interview_done")} className="font-semibold underline">{waiting > (overdue?.items.length ?? 0) ? `See all ${waiting}` : "Open the list"}</Link>
        </p>
      )}
      {overdue && overdue.items.length > 0 && (
        <section aria-labelledby="overdue-list" className="mb-6 rounded-2xl border border-amber-500/40 bg-uk-card px-5">
          <h2 id="overdue-list" className="border-b border-uk-line py-3 font-heading text-base font-semibold text-uk-heading">Overdue: needs a result</h2>
          <ul className="divide-y divide-uk-line">
            {overdue.items.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span className="min-w-0">
                  <Link href={`/admin/applications/${o.id}`} className="font-medium text-uk-heading hover:text-uk-blue">{o.name}</Link>
                  <span className="block text-xs text-uk-muted">
                    {o.position} · {o.statusLabel}
                    {typeof o.since === "string" && isIsoDate(o.since) ? ` · interview on ${formatPostedDate(o.since)}` : ""}
                  </span>
                </span>
                <Link href={`/admin/applications/${o.id}`} className="shrink-0 rounded-lg border border-uk-line px-3 py-1.5 text-xs font-semibold text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading">Set the result</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Quick ranges, custom dates and search */}
      <section className="mb-6 rounded-2xl border border-uk-line bg-uk-card">
        <nav aria-label="Days" className="flex flex-wrap gap-2 border-b border-uk-line p-4">
          {(Object.keys(RANGES) as RangeKey[]).map((key) => (
            <Link
              key={key}
              href={href({ range: key, q })}
              aria-current={range === key ? "page" : undefined}
              className={
                range === key
                  ? "rounded-full bg-uk-blue px-3.5 py-1.5 text-sm font-semibold text-uk-white"
                  : "rounded-full border border-uk-line px-3.5 py-1.5 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
              }
            >
              {RANGES[key].label}
            </Link>
          ))}
        </nav>
        <form method="get" className="flex flex-wrap items-end gap-3 p-4">
          <label className="text-xs font-medium text-uk-muted">
            From
            <input
              type="date"
              name="from"
              defaultValue={from}
              required
              className="mt-1 block h-10 rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring"
            />
          </label>
          <label className="text-xs font-medium text-uk-muted">
            To
            <input
              type="date"
              name="to"
              defaultValue={to}
              className="mt-1 block h-10 rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring"
            />
          </label>
          <label className="relative min-w-52 flex-1">
            <span className="sr-only">Search interviews</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search by name, email, phone or position"
              className="h-10 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <button type="submit" className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading">
            Show
          </button>
          {(q || range !== DEFAULT_RANGE) && (
            <Link href={PATH} className="pb-2.5 text-sm text-uk-muted hover:text-uk-heading">Reset</Link>
          )}
        </form>
      </section>

      {dbError && (
        <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Could not read interviews ({dbError}).</span>
          <a href={href({ ...(range ? { range } : { from, to }), q })} className="ml-auto shrink-0 font-semibold underline">Try again</a>
        </div>
      )}

      {!dbError && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-uk-line bg-uk-card p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-uk-blue/12 text-uk-blue">
            <CalendarClock className="h-5 w-5" />
          </span>
          <p className="text-sm text-uk-body">
            <span className="font-heading text-2xl font-bold text-uk-heading">{items.length}</span>{" "}
            {items.length === 1 ? "interview" : "interviews"} · {rangeText}
            {notGoing && <span className="text-uk-muted"> ({notGoing})</span>}
          </p>
        </div>
      )}

      {!dbError && items.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <CalendarDays className="mx-auto mb-3 h-8 w-8 text-uk-muted" />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">No interviews {q ? "match your search" : "on these days"}</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">
            To schedule one, open an applicant in{" "}
            <Link href="/admin/applications/applicants" className="text-uk-blue hover:text-uk-blue-bright">Job applications</Link>, set the status to
            Interview Scheduled and send the email with the interview date and time.
          </p>
        </section>
      ) : (
        <div className="space-y-5">
          {[...byDay].map(([day, list]) => {
            const rel = relativeDay(day, today);
            return (
              <section key={day} aria-labelledby={`day-${day}`} className="rounded-2xl border border-uk-line bg-uk-card px-5">
                <h2 id={`day-${day}`} className="flex flex-wrap items-center gap-2 border-b border-uk-line py-4 font-heading text-base font-semibold text-uk-heading">
                  {rel && (
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${rel === "Today" ? "bg-uk-blue text-uk-white" : "bg-uk-surface-2 text-uk-body"}`}>
                      {rel}
                    </span>
                  )}
                  {formatInterviewDay(day)}
                  <span className="text-sm font-normal text-uk-muted">
                    · {list.length} {list.length === 1 ? "interview" : "interviews"}
                  </span>
                </h2>
                <ul className="divide-y divide-uk-line">
                  {list.map((i) => (
                    <InterviewRow
                      key={i.applicationId}
                      interview={i}
                      actions={<InterviewActions applicationId={i.applicationId} name={i.name} date={i.date} time={i.time} mode={i.mode} venue={i.venue} cancelled={i.cancelled} today={today} interviewers={i.interviewers} duration={i.duration} />}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
