import Link from "@/components/site/intent-link";
import { Scale } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { getApplications } from "@/lib/applications-store";
import { isApplicationStatus } from "@/lib/applications-validation";
import { effectiveRecommendation, getInterview, listForCompare, listScoredPositions, type CompareCounts, type InterviewListItem } from "@/lib/ai-interview/store";
import { CRITERIA_KEYS, criterionLabel, recommendationLabel, type CriterionKey } from "@/lib/ai-interview/types";
import { aiResultOf, currentDecisionLabel, currentDecisionOf, CURRENT_DECISIONS, isDecisionFilter } from "@/lib/ai-interview/hr-view";
import { integrityOf } from "@/lib/ai-interview/integrity";
import { sortCompareRows } from "@/lib/ai-interview/compare-sort";
import { AutoSubmitForm, CompareTable, type CompareRow } from "./compare-table";

export const metadata = { title: "Compare AI scores" };
export const dynamic = "force-dynamic";

const PATH = "/admin/ai-interviews/compare";
const select = "mt-1 block h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring";
const label = "text-xs font-semibold text-uk-muted";
const isCriterion = (v: unknown): v is CriterionKey => typeof v === "string" && (CRITERIA_KEYS as readonly string[]).includes(v);

function rowOf(i: InterviewListItem & CompareCounts, rank: number, applicationStatus: CompareRow["applicationStatus"]): CompareRow {
  const r = i.evaluation.result!;
  const dec = currentDecisionOf(i);
  const rec = effectiveRecommendation(i);
  return {
    id: i.id,
    rank,
    name: i.candidate.name,
    type: i.experienceType,
    status: i.status,
    applicationStatus,
    needsReview: !!i.needsReview,
    overall: r.overall,
    coverage: typeof r.coverage === "number" ? r.coverage : 100,
    passing: r.passingScore ?? null,
    result: aiResultOf(i),
    recommendation: rec ? recommendationLabel[rec] : "",
    completedAt: i.completedAt ? new Date(i.completedAt).toISOString() : null,
    // Stored 0–100; shown out of 10 as on GrowthValley, and "not covered" when the questions did not assess it.
    scores: Object.fromEntries(CRITERIA_KEYS.map((k) => [k, r.criteria[k] && r.criteria[k].assessed !== false ? Math.round(r.criteria[k].score) / 10 : null])) as Record<CriterionKey, number | null>,
    mcq: i.mcq?.submittedAt && i.mcqTotal ? { correct: i.mcqCorrect, total: i.mcqTotal } : null,
    asked: i.asked,
    answered: i.answered,
    flagCount: i.flags.length,
    integrity: integrityOf(i.flags).level,
    decision: dec?.decision ?? null,
    strengths: r.strengths ?? [],
    concerns: r.weaknesses ?? [],
  };
}

/** Compare AI scores (GrowthValley's AiCompare): every scored candidate for one job, best first, area by area. */
export default async function ComparePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin("ai-interviews");
  const sp = await searchParams;
  const positions = await listScoredPositions();
  const asked = (sp.position ?? "").trim();
  const position = positions.find((p) => p.position.toLowerCase() === asked.toLowerCase())?.position ?? positions[0]?.position ?? "";
  const type = sp.type === "fresher" || sp.type === "experienced" ? sp.type : "";
  const unfinished = sp.unfinished === "1" || sp.unfinished === "true";
  const sort = sp.sort === "name" || sp.sort === "date" || isCriterion(sp.sort) ? sp.sort : "score";
  const minScore = Math.max(0, Math.min(100, Math.floor(Number(sp.minScore)) || 0));
  const result = sp.result === "pass" || sp.result === "fail" || sp.result === "insufficient" ? sp.result : "";
  const decision = isDecisionFilter(sp.decision) ? sp.decision : "";

  const all = position ? await listForCompare(position) : [];
  // As on GrowthValley: scored interviews only, completed (or also ended early with "Include unfinished").
  let base = all.filter((i) => i.evaluation.state === "done" && i.evaluation.result && (i.status === "completed" || (unfinished && i.status === "expired")));
  if (type) base = base.filter((i) => i.experienceType === type);
  // Rank = by score (then the earliest completed), whatever the sort.
  base.sort((a, b) => b.evaluation.result!.overall - a.evaluation.result!.overall || (a.completedAt?.getTime() ?? 0) - (b.completedAt?.getTime() ?? 0));
  const apps = new Map((await getApplications(base.map((i) => i.applicationId)).catch(() => [])).map((a) => [a.id, a.status]));
  const ranked = base.map((i, n) => {
    const st = apps.get(i.applicationId);
    return rowOf(i, n + 1, st && isApplicationStatus(st) ? st : null);
  });
  // Weights: the rubric of this job's best scored interview (the same for everyone in a job).
  const weights = base[0] ? (await getInterview(base[0].id))?.config.criteriaWeights ?? null : null;
  let rows = ranked;
  if (minScore) rows = rows.filter((r) => r.overall >= minScore);
  if (result) rows = rows.filter((r) => r.result === result);
  if (decision) rows = rows.filter((r) => (decision === "none" ? !r.decision : r.decision === decision));
  rows = sortCompareRows(rows, sort);

  // The cards count the rows shown (GrowthValley: stats of the filtered list).
  const stats = {
    scored: rows.length,
    average: rows.length ? Math.round(rows.reduce((t, r) => t + r.overall, 0) / rows.length) : null,
    passed: rows.filter((r) => r.result === "pass").length,
    decided: rows.filter((r) => r.decision).length,
    passingScore: rows[0]?.passing ?? null,
  };
  const criteria = CRITERIA_KEYS.map((k) => ({ key: k, label: criterionLabel[k], weight: weights?.[k] ?? null }));
  const filtered = !!(minScore || result || decision);
  const sortHref = (k: string) => `${PATH}?${new URLSearchParams(Object.entries({ ...sp, position, sort: k === "score" ? "" : k }).filter(([, v]) => v) as [string, string][])}`;
  const clearHref = `${PATH}?${new URLSearchParams(Object.entries({ position, type, unfinished: unfinished ? "1" : "", sort: sort === "score" ? "" : sort }).filter(([, v]) => v) as [string, string][])}`;

  return (
    <>
      <PageHeader
        title="Compare AI scores"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews" }, { label: "Compare" }]}
        description="Every scored candidate for a role, best first, with the score for each area. Tick up to 4 to compare them side by side. Scores guide the review; HR makes the decision."
      />
      {positions.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-10 text-center">
          <Scale className="mx-auto mb-3 h-8 w-8 text-uk-muted" />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">No scored interviews yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-uk-muted">Candidates appear here once they have completed an AI interview and the AI has scored it.</p>
        </section>
      ) : (
        <>
          <AutoSubmitForm className="mb-6 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_14rem_auto] lg:items-end">
            <label className={label}>
              Role
              <select name="position" defaultValue={position} className={select}>
                {positions.map((p) => <option key={p.position} value={p.position}>{p.position} ({p.scored} scored)</option>)}
              </select>
            </label>
            <label className={label}>
              Candidates
              <select name="type" defaultValue={type} className={select}>
                <option value="">Freshers and experienced</option>
                <option value="fresher">Freshers</option>
                <option value="experienced">Experienced</option>
              </select>
            </label>
            <label className="flex h-10 items-center gap-2 text-sm text-uk-body">
              <input type="checkbox" name="unfinished" value="1" defaultChecked={unfinished} className="h-4 w-4 accent-[var(--uk-blue)]" /> Include unfinished interviews
            </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" data-testid="compare-filters">
            <label className={label}>
              Minimum AI score
              <select name="minScore" defaultValue={minScore ? String(minScore) : ""} className={select}>
                <option value="">Any</option>
                {[40, 50, 60, 70, 80, 90].map((n) => <option key={n} value={n}>{n} or more</option>)}
              </select>
            </label>
            <label className={label}>
              AI result
              <select name="result" defaultValue={result} className={select}>
                <option value="">Any</option>
                <option value="pass">Above the passing score</option>
                <option value="fail">Below the passing score</option>
                <option value="insufficient">Too few answers</option>
              </select>
            </label>
            <label className={label}>
              HR decision
              <select name="decision" defaultValue={decision} className={select}>
                <option value="">Any</option>
                <option value="none">Not decided yet</option>
                {CURRENT_DECISIONS.map((d) => <option key={d} value={d}>{currentDecisionLabel[d]}</option>)}
              </select>
            </label>
            <label className={label}>
              Sort
              <select name="sort" defaultValue={sort} className={select}>
                <option value="score">Highest AI score first</option>
                <option value="name">Name (A to Z)</option>
                <option value="date">Latest completed first</option>
                {criteria.map((c) => <option key={c.key} value={c.key}>{c.label} (best first)</option>)}
              </select>
            </label>
            </div>
          </AutoSubmitForm>

          {filtered && (
            <p className="mb-4 text-sm text-uk-body" role="status">
              Showing {rows.length} of {ranked.length} scored candidates. <Link href={clearHref} className="font-semibold text-uk-blue underline">Clear filters</Link>
            </p>
          )}

          <div className="mb-6 grid gap-3 sm:grid-cols-4">
            {[
              ["Scored candidates", stats.scored, ""],
              ["Average score", stats.average ?? "–", stats.passingScore !== null ? `Passing score ${stats.passingScore}` : ""],
              ["Above passing", stats.passed, stats.scored ? `${Math.round((stats.passed / stats.scored) * 100)}% of scored` : ""],
              ["Decided by HR", stats.decided, `${stats.scored - stats.decided} still to review`],
            ].map(([l, v, h]) => (
              <div key={l as string} className="rounded-2xl border border-uk-line bg-uk-card p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-uk-muted">{l}</p>
                <p className="mt-1 font-heading text-2xl font-bold tabular-nums text-uk-heading">{v}</p>
                {h && <p className="text-xs text-uk-muted">{h}</p>}
              </div>
            ))}
          </div>

          <CompareTable key={position} title={position} rows={rows} criteria={criteria} sort={sort} sortHrefs={Object.fromEntries(["score", "name", "date", ...CRITERIA_KEYS].map((k) => [k, sortHref(k)]))} />
        </>
      )}
    </>
  );
}
