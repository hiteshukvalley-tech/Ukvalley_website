import { redirect } from "next/navigation";
import Link from "@/components/site/intent-link";
import { Eye, Inbox } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { requireAdmin } from "@/lib/admin-session";
import { col, effectiveRecommendation, listAwaitingDecision, listPositions } from "@/lib/ai-interview/store";
import { integrityOf } from "@/lib/ai-interview/integrity";
import { evaluationOutcomeLabel, outcomeOf } from "@/lib/ai-interview/scoring";
import { DbError, ExperienceBadge, RecommendationBadge, fmt } from "../ui";
import { IntegrityBadge } from "../hr-dialogs";
import { QuickDecision } from "./quick-decision";
import { AutoSubmitForm } from "../compare/compare-table";

export const metadata = { title: "Awaiting decision" };
export const dynamic = "force-dynamic";

const PATH = "/admin/ai-interviews/inbox";
const select = "h-10 rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring";
/** GrowthValley's "Rows per page" (its Pagination: 10, 25, 50, 100; 25 by default). */
const SIZES = [10, 25, 50, 100] as const;

type Props = { searchParams: Promise<{ position?: string; page?: string; per?: string }> };

/** "3 h", "2 days": how long an evaluated interview has waited for HR. */
function waited(since: Date | undefined): string {
  if (!since) return "";
  const h = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 3600_000));
  if (h < 1) return "under 1 h";
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

/** "4 of 6 answered" per interview (GrowthValley's inbox row): questions asked, answers with text. Empty on a read error. */
async function answeredCounts(ids: string[]): Promise<Map<string, { asked: number; answered: number }>> {
  if (!ids.length) return new Map();
  try {
    const rows = (await col()
      .aggregate([
        { $match: { _id: { $in: ids } } },
        {
          $project: {
            asked: { $size: { $filter: { input: { $ifNull: ["$questions", []] }, cond: { $ne: [{ $ifNull: ["$$this.askedAt", null] }, null] } } } },
            answered: { $size: { $filter: { input: { $ifNull: ["$answers", []] }, cond: { $gt: [{ $strLenCP: { $trim: { input: { $ifNull: ["$$this.text", ""] } } } }, 0] } } } },
          },
        },
      ])
      .toArray()) as { _id: string; asked: number; answered: number }[];
    return new Map(rows.map((r) => [String(r._id), { asked: r.asked, answered: r.answered }]));
  } catch {
    return new Map();
  }
}

/**
 * Completed, scored AI interviews with no HR decision yet (GrowthValley's review inbox): best
 * score first, then the longest waiting, 25 a page, each with Next round / Hold / Reject.
 */
export default async function AwaitingDecisionPage({ searchParams }: Props) {
  await requireAdmin("ai-interviews");
  const sp = await searchParams;
  const position = (sp.position ?? "").trim();
  const per = (SIZES as readonly number[]).includes(Number(sp.per)) ? Number(sp.per) : 25;
  const [{ items, total, page, pages, dbError }, positions] = await Promise.all([
    listAwaitingDecision({ position, page: Number(sp.page) || 1, limit: per }),
    listPositions(),
  ]);
  // The last row of the last page went (decided…): show the new last page, not an empty one (GrowthValley).
  if (!dbError && total > 0 && page > pages) {
    const q = new URLSearchParams({ ...(position && { position }), ...(per !== 25 && { per: String(per) }), page: String(pages) });
    redirect(`${PATH}?${q}`);
  }
  const counts = await answeredCounts(items.map((i) => i.id));

  return (
    <>
      <PageHeader
        title="Awaiting decision"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews" }, { label: "Awaiting decision" }]}
        description="Completed AI interviews with a score and no HR decision yet: the best score first, then the one waiting longest. The AI score only advises; open the interview to review the answers."
      />

      <AutoSubmitForm className="mb-6 flex flex-wrap items-end gap-3 rounded-2xl border border-uk-line bg-uk-card p-4">
        {/* The rows-per-page choice stays when the job changes (GrowthValley keeps ?limit=). */}
        {per !== 25 && <input type="hidden" name="per" value={per} />}
        <label className="w-full text-sm font-medium text-uk-heading sm:w-72">
          Job
          <select name="position" defaultValue={position} className={`mt-1 block w-full ${select}`} data-testid="inbox-job">
            <option value="">All jobs</option>
            {positions.map((p) => <option key={p.position} value={p.position}>{p.position}</option>)}
          </select>
        </label>
        <span className="ml-auto pb-2.5 text-sm text-uk-muted" data-testid="inbox-total">{total} interview{total === 1 ? "" : "s"} awaiting a decision</span>
      </AutoSubmitForm>

      <DbError message={dbError && `Could not read interviews (${dbError}).`} />

      {!dbError && items.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <Inbox className="mx-auto mb-3 h-8 w-8 text-uk-muted" />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">{position ? "Nothing awaiting a decision for this job" : "Nothing awaiting a decision"}</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">Every scored AI interview has an HR decision. New ones appear here once the candidate finishes and the AI has scored the answers.</p>
          <Link href="/admin/ai-interviews/schedule" className="mt-4 inline-flex h-9 items-center rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2">All AI interviews</Link>
        </section>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {items.map((i) => {
              const r = i.evaluation.result;
              const outcome = outcomeOf(r);
              const integrity = integrityOf(i.flags);
              const qa = counts.get(i.id);
              const checks = i.flags.length + (r?.caveats.length ?? 0);
              const tone = outcome === "pass" ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : outcome === "insufficient" ? "bg-amber-500/12 text-amber-800 dark:text-amber-300" : "bg-uk-surface-2 text-uk-heading";
              return (
                <article key={i.id} className="rounded-2xl border border-uk-line bg-uk-card p-5" data-testid="inbox-card">
                  <div className="flex items-start gap-4">
                    <div className={`grid h-16 w-16 shrink-0 place-items-center rounded-2xl font-heading text-2xl font-bold tabular-nums ${tone}`} title={r ? `Passing score ${r.passingScore}` : undefined}>
                      {r?.overall ?? "—"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link href={`/admin/ai-interviews/${i.id}`} className="font-heading text-base font-semibold text-uk-heading hover:text-uk-blue">{i.candidate.name}</Link>
                      <p className="text-sm text-uk-body">{i.position}</p>
                      {outcome && <p className="text-xs text-uk-muted">{evaluationOutcomeLabel[outcome]}{r ? ` · passing score ${r.passingScore}` : ""}</p>}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <RecommendationBadge rec={effectiveRecommendation(i)} overridden={!!i.hr.recommendationOverride} />
                        {i.needsReview && <span className="inline-flex rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">Needs review</span>}
                        <IntegrityBadge integrity={integrity} />
                        <ExperienceBadge type={i.experienceType} />
                        {i.mode === "text" && <span className="rounded-full border border-uk-line px-2 py-0.5 text-xs text-uk-body">Written</span>}
                        {i.endedBy === "time_limit" && <span className="rounded-full border border-uk-line px-2 py-0.5 text-xs text-uk-body">Ended by the time limit</span>}
                        {i.flags.length > 0 && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">{i.flags.length} warning{i.flags.length === 1 ? "" : "s"}</span>}
                        {typeof r?.testScore === "number" && <span className="rounded-full border border-uk-line px-2 py-0.5 text-xs text-uk-body">Test {r.testScore}%</span>}
                      </div>
                    </div>
                    <span className="shrink-0 text-right text-xs text-uk-muted">
                      Waiting {waited(i.completedAt)}
                      <span className="block">{fmt(i.completedAt)}</span>
                      {qa && qa.asked > 0 && <span className="block" data-testid="inbox-answered">{qa.answered} of {qa.asked} answered</span>}
                      {checks > 0 && <span className="block">{checks} thing{checks === 1 ? "" : "s"} to check</span>}
                    </span>
                  </div>
                  {r?.summary && <p className="mt-3 line-clamp-2 text-sm text-uk-body">{r.summary}</p>}
                  <div className="mt-2 flex gap-3 text-xs">
                    <Link href={`/admin/ai-interviews/${i.id}`} className="inline-flex items-center gap-1 text-uk-blue hover:underline"><Eye className="h-3 w-3" /> Open</Link>
                    <Link href={`/admin/ai-interviews/${i.id}#evaluation`} className="text-uk-blue hover:underline">Full report</Link>
                    {i.recording.chunks > 0 && !i.recording.deletedAt && <Link href={`/admin/ai-interviews/${i.id}#recording`} className="text-uk-blue hover:underline">Recording</Link>}
                  </div>
                  <QuickDecision id={i.id} name={i.candidate.name} integrity={integrity} />
                </article>
              );
            })}
          </div>
          <Pagination total={total} page={page} pageSize={per} sizes={SIZES} defaultSize={25} noun="interviews" className="mt-4 rounded-2xl border border-uk-line bg-uk-card" />
        </>
      )}
    </>
  );
}
