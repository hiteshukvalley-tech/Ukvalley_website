import Link from "@/components/site/intent-link";
import { AutoSubmitSelect } from "@/components/admin/auto-submit-select";
import { CircleAlert, FileUser, Plus, Recycle, Search } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { ReorderScope } from "@/components/admin/sortable-rows";
import { paginate } from "@/lib/pagination";
import { listCareersForAdmin } from "@/lib/careers-store";
import { formatExperience, formatPostedDate, jobStatusOf } from "@/lib/careers-shared";
import { ImportButton } from "./import-button";
import { CareerList } from "./sortable-list";
import { FlashToast } from "@/components/admin/toast";

export const metadata = { title: "Job openings" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ page?: string; per?: string; q?: string; status?: string; saved?: string }> };

export default async function CareersAdminPage({ searchParams }: Props) {
  const { page: pageParam, per, q = "", status = "all", saved } = await searchParams;
  const { items, dbError } = await listCareersForAdmin();

  const needle = q.trim().toLowerCase();
  const filtered = items.filter((c) => {
    const st = jobStatusOf(c);
    if (status === "published" && st !== "open") return false;
    if (status === "draft" && st !== "draft") return false;
    if (status === "closed" && st !== "closed") return false;
    return !needle || `${c.role} ${c.slug} ${c.location} ${c.type} ${c.mode}`.toLowerCase().includes(needle);
  });
  // Reordering only makes sense against the full list, so lock it while filtering.
  const filtering = Boolean(needle) || status !== "all";
  const drafts = items.filter((c) => jobStatusOf(c) === "draft").length;
  const closed = items.filter((c) => jobStatusOf(c) === "closed").length;
  // Only published roles are "open" (on the live site, counted on the dashboard); drafts and
  // closed roles are counted apart, in the header and in the footer (QA #7: "Showing all 8 open
  // roles" counted drafts too).
  const open = items.length - drafts - closed;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const shown = { open: 0, draft: 0, closed: 0 };
  for (const c of filtered) shown[jobStatusOf(c)]++;
  const footerNoun =
    status === "published" ? (filtered.length === 1 ? "open role" : "open roles")
    : status === "draft" ? (filtered.length === 1 ? "draft" : "drafts")
    : status === "closed" ? (filtered.length === 1 ? "closed role" : "closed roles")
    : `${filtered.length === 1 ? "role" : "roles"}: ${[`${shown.open} open`, ...(shown.draft ? [plural(shown.draft, "draft")] : []), ...(shown.closed ? [`${shown.closed} closed`] : [])].join(", ")}`;

  const view = paginate(filtered, pageParam, per);

  return (
    <>
      <PageHeader
        title="Job openings"
        crumbs={[{ label: "Job openings" }]}
        description="Open roles listed on /careers and the Team page, in this order. Drag rows to reorder. Draft roles are hidden from the live site."
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/applications"
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
            >
              <FileUser className="h-4 w-4" /> Applications
            </Link>
            <Link
              href="/admin/careers/recycle"
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
            >
              <Recycle className="h-4 w-4" /> Recycle openings
            </Link>
            <Link
              href="/admin/careers/new"
              className="btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright"
            >
              <Plus className="h-4 w-4" /> Add role
            </Link>
          </div>
        }
      />

      {saved === "created" && <FlashToast message="Role created. The live site is updating." />}
      {saved === "created-ai" && <FlashToast message="Role created. The empty description fields were written by AI: open the role to review them." />}
      {dbError && (
        <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">Could not read open roles ({dbError}). Changes will not save until the database is connected.</span>
          <Link href="/admin/careers" className="text-sm font-semibold underline">Try again</Link>
        </div>
      )}

      {!dbError && items.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <h2 className="font-heading text-lg font-semibold text-uk-heading">No open roles in the database yet</h2>
          <p className="mx-auto mt-1 mb-5 max-w-lg text-sm text-uk-muted">
            The live site is showing its built-in open roles. Import them to edit, reorder or unpublish them here — the site will look identical until you change something.
          </p>
          <ImportButton />
        </section>
      ) : (
        <section className="rounded-2xl border border-uk-line bg-uk-card">
          <form method="get" className="flex flex-wrap items-center gap-3 border-b border-uk-line p-4">
          <input type="hidden" name="per" value={String(view.pageSize)} />
            <label className="relative min-w-52 flex-1">
              <span className="sr-only">Search open roles</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Search by role, location, mode or type"
                className="h-10 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            <label>
              <span className="sr-only">Filter by status</span>
              <AutoSubmitSelect
                name="status"
                defaultValue={status}
                className="h-10 rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring"
              >
                <option value="all">All statuses</option>
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="closed">Closed</option>
              </AutoSubmitSelect>
            </label>
            <button type="submit" className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading">
              Search
            </button>
            {filtering && (
              <Link href="/admin/careers" className="text-sm text-uk-muted hover:text-uk-heading">Clear</Link>
            )}
          </form>

          <p className="border-b border-uk-line px-4 py-2 text-xs text-uk-muted">
            {/* Drafts and closed roles are not "open": counted apart (QA: "8 of 8 open roles · 3 drafts"). */}
            {plural(open, "open role")} on the live site{drafts > 0 ? ` · ${plural(drafts, "draft")} (not live)` : ""}{closed > 0 ? ` · ${closed} closed` : ""}
            {filtering ? ` · ${filtered.length} of ${plural(items.length, "role")} match` : ""}
          </p>

          {filtered.length === 0 ? (
            <p className="p-8 text-center text-sm text-uk-muted">No open roles match your search.</p>
          ) : (
            <>
            <ReorderScope all={items.map((x) => x.slug)} start={view.start}>
            <CareerList
              // Re-mount from fresh server data after any save/refresh.
              key={view.slice.map((c) => `${c.slug}:${jobStatusOf(c)}:${c.role}`).join("|")}
              locked={filtering}
              initial={view.slice.map((c) => ({
                slug: c.slug,
                title: c.role,
                type: c.type,
                location: c.location,
                mode: c.mode,
                experience: formatExperience(c.experienceMin, c.experienceMax),
                posted: formatPostedDate(c.postedAt),
                published: c.published,
                status: jobStatusOf(c),
              }))}
            />
            </ReorderScope>
            <Pagination total={view.total} page={view.page} pageSize={view.pageSize} noun={footerNoun} />
            </>
          )}
        </section>
      )}
    </>
  );
}
