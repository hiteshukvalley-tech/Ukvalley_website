import Link from "@/components/site/intent-link";
import { CalendarDays, CircleCheck, CircleX, Info, Settings, Video } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { requireAdmin } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/db/client";
import { readPaging } from "@/lib/pagination";
import { getSettings } from "@/lib/round2/store";
import { BOOKING_TABS, isBookingTab, round2Setup } from "@/lib/round2/shared";
import { listBookings } from "@/lib/round2/service";
import { listCareerRolesForAdmin } from "@/lib/careers-store";
import { cn } from "@/lib/utils";
import { BookingRowActions } from "./booking-actions";
import { BookingFilters } from "./filters";
import { InviteButton } from "./invite-dialog";
import { AiScore, BookingStatusPill, btnSecondary, fmt } from "./ui";

export const metadata = { title: "Round 2 bookings" };
export const dynamic = "force-dynamic";

const SIZES = [25, 50, 100] as const;

/**
 * Careers → Round 2 bookings: who booked which time with whom (and the
 * meeting link), who has not booked yet, and "Send booking links" to
 * shortlisted candidates, filtered by job and AI interview score.
 */
export default async function BookingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin("applications");
  const sp = await searchParams;
  const tab = isBookingTab(sp.tab) ? sp.tab : "upcoming";
  const { page, pageSize } = readPaging(sp.page, sp.per, 50, SIZES);
  const job = (sp.job ?? "").slice(0, 100);
  const q = (sp.q ?? "").slice(0, 100);

  let data: Awaited<ReturnType<typeof listBookings>> | null = null;
  let dbError = hasDatabaseUrl() ? "" : "The database is not configured (MONGODB_URI).";
  const [settings, roles] = await Promise.all([getSettings().catch(() => null), listCareerRolesForAdmin().catch(() => [])]);
  if (!dbError) {
    try {
      data = await listBookings({ status: tab === "all" ? undefined : tab, job, q, page, limit: pageSize });
    } catch (e) {
      dbError = e instanceof Error ? e.message : "Could not read the bookings.";
    }
  }
  // Open roles first; draft and closed ones after, marked (a draft can still have applicants).
  const jobs = [...roles.filter((r) => r.published), ...roles.filter((r) => !r.published)].map((r) => ({
    id: r.role,
    title: r.published ? r.role : `${r.role} (${r.closed ? "closed" : "draft"})`,
    status: r.published ? "open" : "closed",
  }));
  const enabled = !!settings?.enabled;
  // Setup checklist (QA #37): booking off, no interviewers, no hours, missing meeting links.
  const setup = settings ? round2Setup(settings) : null;
  const tabHref = (t: string) => {
    const n = new URLSearchParams();
    if (t !== "upcoming") n.set("tab", t);
    if (job) n.set("job", job);
    if (q) n.set("q", q);
    return `/admin/bookings${n.size ? `?${n}` : ""}`;
  };

  return (
    <>
      <PageHeader
        title="Round 2 bookings"
        crumbs={[{ label: "Round 2 interviews", href: "/admin/bookings" }, { label: "Round 2 bookings" }]}
        description="Candidates choose their own interview time from the free slots. Each slot can be booked once."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/booking-settings" className={btnSecondary}>
              <Settings className="h-4 w-4" /> Settings
            </Link>
            <InviteButton jobs={jobs} disabled={!enabled} />
          </div>
        }
      />

      {setup && setup.some((x) => !x.done) && (
        <section aria-labelledby="round2-setup" data-testid="round2-setup" className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 id="round2-setup" className="font-semibold">Round 2 booking is not ready yet</h2>
            <p className="mt-0.5">Candidates can only book a time once everything below is done.</p>
            <ul className="mt-2 space-y-1">
              {setup.map((x) => (
                <li key={x.key} className="flex items-center gap-2">
                  {x.done ? <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> : <CircleX className="h-4 w-4 shrink-0 text-red-600" aria-hidden />}
                  <span>{x.label}<span className="sr-only">{x.done ? " (done)" : " (to do)"}</span></span>
                </li>
              ))}
            </ul>
            <Link href="/admin/booking-settings" className="mt-3 inline-block font-semibold underline">Open Round 2 settings to fix this</Link>
          </div>
        </section>
      )}
      {dbError && (
        <p role="alert" className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          Could not read the bookings ({dbError}).
        </p>
      )}

      <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Booking status">
        {BOOKING_TABS.map(([v, l]) => {
          const n = data?.counts[v];
          return (
            <Link
              key={v}
              href={tabHref(v)}
              aria-current={tab === v ? "page" : undefined}
              className={cn(
                "rounded-full px-3 py-1.5 text-sm transition-colors",
                tab === v ? "bg-uk-blue text-uk-white" : "border border-uk-line bg-uk-card text-uk-body hover:bg-uk-surface-2"
              )}
            >
              {l}
              {n !== undefined && <span className="ml-1 opacity-70">{n}</span>}
            </Link>
          );
        })}
      </nav>

      <BookingFilters jobs={jobs} />

      {data && !data.items.length && (
        <div className="rounded-2xl border border-uk-line bg-uk-card p-10 text-center">
          <CalendarDays className="mx-auto mb-2 h-7 w-7 text-uk-muted" />
          <p className="font-medium text-uk-heading">No bookings here</p>
          <p className="mt-1 text-sm text-uk-muted">{tab === "upcoming" ? "Booked interviews that are still to come show here." : "Nothing matches these filters."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-2xl border border-uk-line bg-uk-card">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-uk-surface-2 text-left text-xs uppercase text-uk-muted">
                <tr>
                  <th className="p-3">Candidate</th>
                  <th className="p-3">AI score</th>
                  <th className="p-3">Interview time</th>
                  <th className="p-3">Interviewer</th>
                  <th className="p-3">Meeting</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id} className="border-t border-uk-line align-top">
                    <td className="p-3">
                      <Link href={`/admin/applications/${r.applicationId}`} className="font-medium text-uk-heading hover:text-uk-blue">{r.candidateName}</Link>
                      <span className="block text-xs text-uk-muted">{r.position}</span>
                    </td>
                    <td className="p-3"><AiScore value={r.aiScore} id={r.aiInterviewId} /></td>
                    <td className="p-3 text-uk-body">
                      {r.start ? <span className="font-medium text-uk-heading">{fmt(r.start)}</span> : <span className="text-uk-muted">—</span>}
                      {r.changes > 0 && <span className="block text-xs text-uk-muted">moved {r.changes}×</span>}
                      {r.status === "invited" && r.expiresAt && <span className="block text-xs text-uk-muted">Link valid until {fmt(r.expiresAt)}</span>}
                      {r.syncError && <span className="block max-w-[16rem] text-xs text-destructive">{r.syncError}</span>}
                    </td>
                    <td className="p-3 text-uk-body">{r.interviewerName || <span className="text-uk-muted">—</span>}</td>
                    <td className="p-3">
                      {r.meetLink ? (
                        <a href={r.meetLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-uk-blue hover:underline">
                          <Video className="h-4 w-4" /> Join
                        </a>
                      ) : r.status === "booked" ? (
                        <span className="text-xs text-amber-700 dark:text-amber-300">No link</span>
                      ) : (
                        <span className="text-uk-muted">—</span>
                      )}
                      {r.meetError && <span className="block max-w-[14rem] text-xs text-destructive">{r.meetError}</span>}
                    </td>
                    <td className="p-3">
                      <BookingStatusPill status={r.status} label={r.statusLabel} />
                      {r.emailResult === "failed" && <span className="block text-xs text-destructive">Link email failed</span>}
                      {r.auto && <span className="block text-xs text-uk-muted">sent automatically</span>}
                    </td>
                    <td className="p-3 text-right">
                      {/* A booking whose time has passed is kept as booked but closed: nothing to change. */}
                      {(r.open || r.status !== "booked") && <BookingRowActions id={r.id} applicationId={r.applicationId} status={r.status} candidateName={r.candidateName} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination total={data.total} page={data.page} pageSize={pageSize} noun="bookings" sizes={SIZES} defaultSize={50} className="mt-4" />
        </>
      )}
    </>
  );
}
