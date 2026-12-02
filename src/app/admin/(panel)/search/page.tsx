import Link from "@/components/site/intent-link";
import { ChevronRight, CircleAlert, Search, Users } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { currentPanel, requireAdmin } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { listApplications } from "@/lib/applications-store";
import { applicationRef } from "@/lib/application-status-emails";
import { readPaging } from "@/lib/pagination";
import { ApplicationStatusBadge, formatApplicationDate } from "../applications/application-ui";

export const metadata = { title: "Search" };
export const dynamic = "force-dynamic";

const PAGE_SIZES = [10, 25, 50, 100] as const;

/** The text with the first match marked, cut to the part around it. */
function Highlight({ text, q }: { text: string; q: string }) {
  const value = String(text ?? "");
  const i = value.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return <>{value}</>;
  const start = Math.max(0, i - 80);
  return (
    <>
      {start > 0 && "…"}
      {value.slice(start, i)}
      <mark className="rounded bg-uk-yellow/40 px-0.5 text-inherit">{value.slice(i, i + q.length)}</mark>
      {value.slice(i + q.length, i + q.length + 160)}
      {i + q.length + 160 < value.length && "…"}
    </>
  );
}

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

type Props = { searchParams: Promise<{ q?: string; page?: string; per?: string }> };

/**
 * Candidate search (as GrowthValley's SearchPage, opened from the search box
 * in the top bar with Enter / "See all results"): every application whose
 * name, email, phone, role, location, current company or application ID
 * (UKV-…) matches, with paging.
 */
export default async function SearchPage({ searchParams }: Props) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 100);
  const tooShort = q.length < 2;
  const candidates = canUseArea(me.role, me.access, "applications");
  const hrPanel = (await currentPanel()) === "hr";
  const { page, pageSize } = readPaging(sp.page, sp.per, 10, PAGE_SIZES);
  const data = !tooShort && candidates ? await listApplications({ q, page, pageSize }) : null;

  return (
    <>
      <PageHeader
        title={tooShort ? "Search" : `Search: “${q}”`}
        crumbs={[{ label: "Search" }]}
        description={candidates ? "Results from candidates." : hrPanel ? "Search the HR panel." : "Search the admin panel."}
      />

      <form method="get" className="mb-6 flex flex-wrap items-center gap-3">
        <label className="relative min-w-52 flex-1">
          <span className="sr-only">Search candidates</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Name, email, phone, role, location, company or application ID"
            className="h-10 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <button type="submit" className="h-10 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white hover:bg-uk-blue-bright">Search</button>
      </form>

      {!candidates ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center text-sm text-uk-muted">
          Candidate search needs the Applications section. Use the search box at the top to find panel sections and page text.
        </section>
      ) : tooShort ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <Search className="mx-auto mb-3 h-8 w-8 text-uk-muted" />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">Type at least 2 characters</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">Enter a name, email, phone number or word in the search box at the top and press Search to find candidates.</p>
        </section>
      ) : (
        <section aria-labelledby="search-candidates">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="search-candidates" className="flex items-center gap-2 font-heading text-base font-semibold text-uk-heading">
              <Users className="h-4 w-4 text-uk-muted" /> Candidates
              {data && <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-medium text-uk-body">{data.total}</span>}
            </h2>
            {!!data?.total && (
              <Link href={`/admin/applications/applicants?${new URLSearchParams({ q })}`} className="inline-flex h-8 items-center gap-1 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading">
                Open in All applicants <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
          {data?.dbError ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Could not search candidates ({data.dbError}).
            </div>
          ) : !data?.items.length ? (
            <div className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
              <h3 className="font-heading text-base font-semibold text-uk-heading">No candidates match</h3>
              <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">Search by name, email, phone, job role, location, current company or application ID (e.g. UKV-3F9A1C2B).</p>
            </div>
          ) : (
            <>
              <ul className="space-y-2">
                {data.items.map((a) => (
                  <li key={a.id}>
                    <Link href={`/admin/applications/${a.id}`} className="flex items-center gap-3 rounded-2xl border border-uk-line bg-uk-card p-3 transition hover:border-uk-blue/50 sm:p-4">
                      <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-uk-blue/15 text-sm font-bold text-uk-blue">{initials(a.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold text-uk-heading"><Highlight text={a.name} q={q} /></span>
                          <span className="text-xs text-uk-muted">{applicationRef(a.id)}</span>
                          <ApplicationStatusBadge status={a.status} />
                        </span>
                        <span className="mt-0.5 block truncate text-sm text-uk-body"><Highlight text={a.position} q={q} /></span>
                        <span className="mt-0.5 block break-words text-xs text-uk-muted">
                          <Highlight text={a.email} q={q} />
                          {a.phone && <> · <Highlight text={a.phone} q={q} /></>}
                          {a.location && <> · <Highlight text={a.location} q={q} /></>}
                          {a.currentCompany && <> · <Highlight text={a.currentCompany} q={q} /></>}
                          {" · "}Applied {formatApplicationDate(a.createdAt)}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-uk-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
              <Pagination total={data.total} page={page} pageSize={pageSize} sizes={PAGE_SIZES} defaultSize={10} noun="candidates" />
            </>
          )}
        </section>
      )}
    </>
  );
}
