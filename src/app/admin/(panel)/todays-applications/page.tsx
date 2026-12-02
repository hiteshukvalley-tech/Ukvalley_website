import Link from "@/components/site/intent-link";
import { readAiFilters } from "@/lib/applications-ai-shared";
import { ArrowRight, CalendarCheck, CircleAlert } from "lucide-react";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { listApplications } from "@/lib/applications-store";
import { listCareerRolesForAdmin } from "@/lib/careers-store";
import { hasMailer } from "@/lib/mailer";
import { addDays } from "../interviews/interview-ui";
import { formatPostedDate, todayInIndia } from "@/lib/careers-shared";
import { isApplicationStatus } from "@/lib/applications-validation";
import {
  ApplicationsList, applicantsHref, exportRolesOf, listHref, readColumns, readListPaging, readView, roleRows, type ListFilters,
} from "../applications/applications-list";

export const metadata = { title: "Today's applications" };
export const dynamic = "force-dynamic";

const PATH = "/admin/todays-applications";

type Props = {
  searchParams: Promise<{
    q?: string; status?: string; page?: string; per?: string; view?: string; day?: string;
    aiMin?: string; aiResult?: string; aiRecording?: string; sort?: string;
    /** the table's column filters (c_name, c_email …) */
    [column: `c_${string}`]: string | undefined;
  }>;
};

/**
 * Only the applications that came in today (India time, from midnight), newest
 * first — with the same status tabs, search, Grid / Table views and table
 * filters as All applicants. It moves on to the new day by itself.
 */
export default async function TodaysApplicationsPage({ searchParams }: Props) {
  const me = await requireAdmin("applications");
  const sp = await searchParams;
  const { q = "", status = "all", page: pageParam, per } = sp;
  // Today's applications also shows yesterday's (?day=yesterday), with a switch between the two.
  const yesterday = sp.day === "yesterday";
  const now = todayInIndia();
  const today = yesterday ? addDays(now, -1) : now;
  const dayWord = yesterday ? "yesterday" : "today";

  const view = readView(sp.view);
  // 25 per page by default in both views (rows per page: 25 / 50 / 100).
  const { page, pageSize } = readListPaging(view, pageParam, per);
  const columns = view === "table" ? readColumns(sp) : undefined;
  const filters: ListFilters = {
    basePath: PATH,
    keep: { ...(view === "table" ? { view: "table" } : {}), ...(yesterday ? { day: "yesterday" } : {}) },
    status: isApplicationStatus(status) ? status : "all",
    q,
    dates: { mode: "single", from: today, to: "" },
    pageSize,
    columns,
    lockDates: true,
    ai: readAiFilters(sp),
  };

  const [{ items, total, counts, roles, dbError }, careers, canEmail] = await Promise.all([
    listApplications({ lean: true, status: filters.status, q, from: today, columns, page, pageSize, ai: filters.ai, sort: filters.ai?.sort }),
    listCareerRolesForAdmin(),
    hasMailer(me.id),
  ]);
  const dayHref = (y: boolean) => {
    const p = new URLSearchParams();
    if (view === "table") p.set("view", "table");
    if (y) p.set("day", "yesterday");
    const qs = p.toString();
    return qs ? `${PATH}?${qs}` : PATH;
  };
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total > 0 && page > pages) redirect(listHref(filters, { page: pages }));

  return (
    <>
      <PageHeader
        // As GrowthValley: yesterday's list has its own title and crumb.
        title={yesterday ? "Yesterday's applications" : "Today's applications"}
        crumbs={[
          { label: "Job applications", href: "/admin/applications" },
          { label: yesterday ? "Yesterday" : "Today" },
        ]}
        description={`Applications received ${dayWord}, ${formatPostedDate(today)} (India time), newest first. Older ones are in All applicants.`}
        action={
          <Link
            href={applicantsHref("", undefined, view)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
          >
            All applicants <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />

      {dbError && (
        <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Could not read applications ({dbError}).</span>
        </div>
      )}

      {/* Today at a glance */}
      {!dbError && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-uk-line bg-uk-card p-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-uk-blue/12 text-uk-blue">
            <CalendarCheck className="h-5 w-5" />
          </span>
          <p className="text-sm text-uk-body">
            <span className="font-heading text-2xl font-bold text-uk-heading">{counts.all}</span>{" "}
            {counts.all === 1 ? "application" : "applications"} {dayWord}
            {counts.new > 0 && (
              <>
                {" · "}
                <span className="font-semibold text-uk-blue">{counts.new} still new</span>
              </>
            )}
          </p>
          <div role="group" aria-label="Day" className="ml-auto inline-flex rounded-lg border border-uk-line bg-uk-surface-2 p-1">
            {[false, true].map((y) => (
              <Link
                key={String(y)}
                href={dayHref(y)}
                aria-current={yesterday === y ? "page" : undefined}
                className={yesterday === y ? "inline-flex h-8 items-center rounded-md bg-uk-card px-3 text-sm font-semibold text-uk-blue shadow-sm" : "inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-uk-muted transition-colors hover:text-uk-heading"}
              >
                {y ? "Yesterday" : "Today"}
              </Link>
            ))}
          </div>
        </div>
      )}

      <ApplicationsList
        filters={filters}
        items={items}
        total={total}
        counts={counts}
        page={page}
        today={today}
        noneYet={false}
        dbError={dbError}
        view={view}
        viewSwitch
        canEmail={canEmail}
        exportRoles={exportRolesOf(roleRows(roles, careers))}
      />
    </>
  );
}
