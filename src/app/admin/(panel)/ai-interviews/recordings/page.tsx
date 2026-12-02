import Link from "@/components/site/intent-link";
import { Eye, Video } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { requireAdmin } from "@/lib/admin-session";
import { listPositions, listRecordings, type RecordingFilter } from "@/lib/ai-interview/store";
import { DbError, StatusBadge, fmt } from "../ui";
import { InlinePlayer } from "./inline-player";
import { AutoSubmitForm } from "../compare/compare-table";

export const metadata = { title: "Recordings" };
export const dynamic = "force-dynamic";

const PATH = "/admin/ai-interviews/recordings";
const field = "mt-1 block h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring";

const TABS: { key: RecordingFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "yes", label: "With recording" },
  { key: "none", label: "No recording received" },
  { key: "deleted", label: "Deleted" },
];

type Props = { searchParams: Promise<{ has?: string; position?: string; q?: string; page?: string; per?: string }> };

// Rows per page (GrowthValley's recordings list: 25 by default).
const SIZES = [25, 50, 100] as const;

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Every AI interview recording in one place (GrowthValley's "Recordings"):
 * which interviews have one, which never sent one, and which were deleted.
 * Recordings are encrypted and play only inside the admin.
 */
export default async function RecordingsPage({ searchParams }: Props) {
  await requireAdmin("ai-interviews");
  const sp = await searchParams;
  const has = (TABS.some((t) => t.key === sp.has) ? sp.has : "all") as RecordingFilter;
  const position = (sp.position ?? "").trim();
  const q = (sp.q ?? "").trim();
  const per = (SIZES as readonly number[]).includes(Number(sp.per)) ? Number(sp.per) : 25;
  const [{ items, counts, total, page, dbError }, positions] = await Promise.all([listRecordings({ has, position, q, page: Number(sp.page) || 1, limit: per }), listPositions()]);
  const tabHref = (k: RecordingFilter) => `${PATH}?${new URLSearchParams(Object.entries({ has: k === "all" ? "" : k, position, q, per: per === 25 ? "" : String(per) }).filter(([, v]) => v) as [string, string][])}`;

  return (
    <>
      <PageHeader
        title="Interview recordings"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews/schedule" }, { label: "Recordings" }]}
        description="The camera and microphone recording of every candidate who took an AI interview, newest first. Press Play to watch it here, or open the interview for the transcript with time links. Recordings are encrypted, play only here in the panel and are deleted after the retention period in Settings."
      />

      {/* GrowthValley's order: Job and Search (applied at once), then the recording tabs. */}
      <AutoSubmitForm className="mb-4 flex flex-wrap items-end gap-3">
        {has !== "all" && <input type="hidden" name="has" value={has} />}
        {per !== 25 && <input type="hidden" name="per" value={per} />}
        <label className="w-full text-sm font-medium text-uk-body sm:w-64">
          Job
          <select name="position" defaultValue={position} className={field} data-testid="rec-job">
            <option value="">All jobs</option>
            {positions.map((p) => <option key={p.position} value={p.position}>{p.position}</option>)}
          </select>
        </label>
        <label className="w-full text-sm font-medium text-uk-body sm:w-72">
          Search
          <input type="search" name="q" defaultValue={q} placeholder="Name, email or role" className={field} data-testid="rec-search" />
        </label>
      </AutoSubmitForm>

      <nav aria-label="Show" role="tablist" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link key={t.key} href={tabHref(t.key)} role="tab" aria-selected={has === t.key} aria-current={has === t.key ? "page" : undefined} className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${has === t.key ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:bg-uk-surface-2"}`}>
            {t.label} <span className="tabular-nums opacity-80">{counts[t.key]}</span>
          </Link>
        ))}
      </nav>

      <DbError message={dbError && `Could not read recordings (${dbError}).`} />

      {!dbError && items.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <Video className="mx-auto mb-3 h-8 w-8 text-uk-muted" />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">{has === "none" ? "Every taken interview has a recording" : "No recordings yet"}</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">Interviews appear here once a candidate starts the AI interview with camera and microphone (text-only interviews are not recorded).</p>
        </section>
      ) : (
        <ul className="space-y-3" aria-label="Interview recordings" data-testid="rec-list">
          {items.map((i) => {
            const rec = i.recording;
            const deleted = !!rec.deletedAt;
            const received = rec.chunks > 0 && !deleted;
            const state = i.status === "in_progress" ? "Uploading" : i.status === "completed" ? "Complete" : "Interrupted (part saved)";
            const open = (
              <Link href={`/admin/ai-interviews/${i.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-xs font-semibold text-uk-body hover:bg-uk-surface-2">
                <Eye className="h-3.5 w-3.5" /> Open interview
              </Link>
            );
            const overall = i.evaluation.state === "done" ? i.evaluation.result?.overall : undefined;
            return (
              <li key={i.id} className="rounded-2xl border border-uk-line bg-uk-card p-4 sm:p-5" data-testid="rec-row">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/ai-interviews/${i.id}`} className="font-heading font-semibold text-uk-heading hover:text-uk-blue">{i.candidate.name}</Link>
                      <StatusBadge status={i.status} withdrawn={!!i.withdrawnAt} retaken={!!i.retakenBy} />
                      {typeof overall === "number" && <span className="text-xs font-semibold text-uk-body">AI score {overall}/100</span>}
                    </div>
                    <p className="mt-0.5 text-sm text-uk-body">{i.position}</p>
                    <p className="mt-0.5 text-xs text-uk-muted">
                      {i.candidate.email} · Started {fmt(i.startedAt)}
                      {i.completedAt ? ` · completed ${fmt(i.completedAt)}` : ""}
                    </p>
                    <p className="mt-1 text-sm" data-testid="rec-summary">
                      {received ? (
                        <span className="text-uk-body">
                          <Video className="mr-1 inline h-3.5 w-3.5 text-uk-blue" />
                          {rec.segments > 1 ? `${rec.segments} parts · ` : ""}
                          {size(rec.bytes)}
                          {state !== "Complete" ? ` · ${state}` : ""}
                          {rec.deleteAfter ? ` · deleted after ${fmt(rec.deleteAfter)}` : ""}
                        </span>
                      ) : deleted ? (
                        <span className="text-uk-muted">Recording deleted {fmt(rec.deletedAt)}</span>
                      ) : (
                        <span className="font-medium text-amber-700 dark:text-amber-300">No recording received</span>
                      )}
                    </p>
                  </div>
                  {/* Play, then Open interview (GrowthValley); the players open below the row. */}
                  {received ? <InlinePlayer id={i.id} segments={rec.segments}>{open}</InlinePlayer> : <div className="flex flex-wrap items-center gap-2">{open}</div>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!dbError && total > 0 && (
        <Pagination total={total} page={page} pageSize={per} sizes={SIZES} defaultSize={25} noun="interviews" className="mt-4 rounded-2xl border border-uk-line bg-uk-card" />
      )}
    </>
  );
}
