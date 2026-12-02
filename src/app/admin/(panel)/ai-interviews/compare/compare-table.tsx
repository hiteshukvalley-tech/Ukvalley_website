"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "@/components/site/intent-link";
import { ChevronDown, X } from "lucide-react";
import type { CriterionKey, ExperienceType } from "@/lib/ai-interview/types";
import type { CurrentDecision } from "@/lib/ai-interview/hr-view";
import type { ApplicationStatus } from "@/lib/applications-validation";
import { ApplicationStatusBadge } from "../../applications/application-ui";
import { DecisionBadge, NeedsReviewBadge, TypeBadge } from "../hr-badges";

// The Compare AI scores ranking and "Side by side" (up to 4 ticked), as on GrowthValley.

/** The filters apply as soon as one changes (GrowthValley has no "Show" button); a search box after a short pause in typing. */
export function AutoSubmitForm({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChange = (e: FormEvent<HTMLFormElement>) => {
    if (timer.current) clearTimeout(timer.current);
    const t = e.target as HTMLInputElement;
    const typing = t.tagName === "INPUT" && (t.type === "search" || t.type === "text");
    timer.current = setTimeout(() => ref.current?.requestSubmit(), typing ? 350 : 0);
  };
  return (
    <form ref={ref} method="get" className={className} onChange={onChange}>
      {children}
      <noscript>
        <button type="submit" className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2">Show</button>
      </noscript>
    </form>
  );
}

export type CompareRow = {
  id: string;
  rank: number;
  name: string;
  type: ExperienceType;
  status: string;
  applicationStatus: ApplicationStatus | null;
  needsReview: boolean;
  overall: number;
  /** share of the rubric the answers covered, 0-100 */
  coverage: number;
  passing: number | null;
  result: "pass" | "fail" | "insufficient" | null;
  recommendation: string;
  completedAt: string | null;
  /** 0-10 per area, null = not covered by the questions */
  scores: Record<CriterionKey, number | null>;
  mcq: { correct: number; total: number } | null;
  asked: number;
  answered: number;
  flagCount: number;
  integrity: "clean" | "minor" | "serious";
  decision: CurrentDecision | null;
  strengths: string[];
  concerns: string[];
};
type Criterion = { key: CriterionKey; label: string; weight: number | null };

const MAX = 4;
const th = "whitespace-nowrap border-b border-uk-line px-3 py-3 text-left text-xs font-medium uppercase tracking-wide text-uk-muted";
const td = "px-3 py-3 align-top text-sm text-uk-body";

/** A 0–10 area score as a coloured cell (green strong, amber middling, red weak; "—" = not covered). */
function ScoreCell({ score }: { score: number | null }) {
  if (score === null) return <span className="text-xs text-uk-muted" title="Not covered by the questions">—</span>;
  const cls = score >= 7 ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : score >= 5 ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-red-500/12 text-red-700 dark:text-red-300";
  return <span className={`inline-flex h-7 min-w-9 items-center justify-center rounded-md px-1.5 text-sm font-semibold tabular-nums ${cls}`}>{score}</span>;
}

function Overall({ r }: { r: CompareRow }) {
  const cls = r.result === "pass" ? "text-emerald-700 dark:text-emerald-300" : r.result === "fail" ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300";
  return (
    <span className="whitespace-nowrap">
      <span className={`font-heading text-lg font-bold tabular-nums ${cls}`}>{r.overall ?? "–"}</span>
      <span className="text-xs text-uk-muted">/100</span>
    </span>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");

const SORT_HINT: Record<string, string> = { score: "highest score first", name: "A to Z", date: "latest completed first" };

function SortHead({ k, sort, href, children, title, className = th }: { k: string; sort: string; href: string; children: ReactNode; title?: string; className?: string }) {
  const on = sort === k;
  return (
    <th scope="col" className={className} aria-sort={on ? (k === "name" ? "ascending" : "descending") : "none"} title={title}>
      <Link href={href} replace scroll={false} aria-label={`Sort by ${typeof children === "string" ? children : k}, ${SORT_HINT[k] ?? "best first"}`} className={`inline-flex items-start gap-1 text-left hover:text-uk-heading ${on ? "text-uk-heading" : ""}`}>
        <span>{children}</span>
        <ChevronDown className={`mt-0.5 h-3 w-3 ${on ? (k === "name" ? "rotate-180" : "") : "opacity-30"}`} aria-hidden />
      </Link>
    </th>
  );
}

export function CompareTable({ title, rows, criteria, sort, sortHrefs }: { title: string; rows: CompareRow[]; criteria: Criterion[]; sort: string; sortHrefs: Record<string, string> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX ? p : [...p, id]));
  const chosen = picked.map((id) => rows.find((r) => r.id === id)).filter((r): r is CompareRow => !!r);

  return (
    <div className="space-y-6">
      {chosen.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-uk-line bg-uk-card" aria-labelledby="side-by-side">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-uk-line px-5 py-4">
            <h2 id="side-by-side" className="font-heading text-lg font-semibold text-uk-heading">Side by side</h2>
            <span className="text-xs text-uk-muted">AI scores are a guide: read the answers before deciding.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr>
                  <th scope="col" className={`${th} w-48`}><span className="sr-only">Area</span></th>
                  {chosen.map((r) => (
                    <th key={r.id} scope="col" className={`${th} normal-case tracking-normal`}>
                      <span className="flex items-start justify-between gap-2">
                        <Link href={`/admin/ai-interviews/${r.id}`} className="text-sm font-semibold text-uk-heading hover:text-uk-blue hover:underline">#{r.rank} {r.name}</Link>
                        <button type="button" className="text-uk-muted hover:text-uk-heading" onClick={() => toggle(r.id)} aria-label={`Remove ${r.name} from the comparison`}><X className="h-3.5 w-3.5" /></button>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-uk-line">
                <tr>
                  <th scope="row" className={`${td} font-semibold text-uk-heading`}>AI score</th>
                  {chosen.map((r) => <td key={r.id} className={td}><Overall r={r} /><span className="block text-xs text-uk-muted">{r.recommendation}</span></td>)}
                </tr>
                {criteria.map((c) => (
                  <tr key={c.key}>
                    <th scope="row" className={`${td} font-medium`}>{c.label} {c.weight !== null && <span className="text-xs font-normal text-uk-muted">{c.weight}%</span>}</th>
                    {chosen.map((r) => <td key={r.id} className={td}><ScoreCell score={r.scores[c.key]} /></td>)}
                  </tr>
                ))}
                <tr>
                  <th scope="row" className={`${td} font-medium`}>Test / answers</th>
                  {chosen.map((r) => <td key={r.id} className={td}>{r.mcq ? `${r.mcq.correct}/${r.mcq.total} correct` : "No test"} · {r.answered}/{r.asked} answered</td>)}
                </tr>
                <tr>
                  <th scope="row" className={`${td} font-medium`}>Warnings</th>
                  {chosen.map((r) => <td key={r.id} className={td}>{r.flagCount ? <span className="text-amber-700 dark:text-amber-300">{r.flagCount} to check</span> : "None"}</td>)}
                </tr>
                {(["strengths", "concerns"] as const).map((k) => (
                  <tr key={k}>
                    <th scope="row" className={`${td} font-medium`}>{k === "strengths" ? "Strengths" : "Concerns"}</th>
                    {chosen.map((r) => (
                      <td key={r.id} className={td}>
                        <ul className="list-disc space-y-1 pl-4 text-xs">{r[k].length ? r[k].map((s, n) => <li key={n}>{s}</li>) : <li className="list-none text-uk-muted">—</li>}</ul>
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th scope="row" className={`${td} font-medium`}>HR decision</th>
                  {chosen.map((r) => <td key={r.id} className={td}><DecisionBadge d={r.decision} /></td>)}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-uk-line bg-uk-card" aria-labelledby="ranking">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-uk-line px-5 py-4">
          <h2 id="ranking" className="font-heading text-lg font-semibold text-uk-heading">Ranking{title ? `: ${title}` : ""}</h2>
          <span className="text-xs text-uk-muted">{picked.length ? `${picked.length} of ${MAX} picked for side by side` : `Tick candidates to compare (up to ${MAX})`} · click a column title to sort; # is always the rank by score</span>
        </div>
        {rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-uk-muted">No scored interviews match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: `${50 + criteria.length * 6}rem` }}>
              <thead>
                <tr>
                  <th scope="col" className={th}><span className="sr-only">Compare</span></th>
                  <th scope="col" className={th}>#</th>
                  <SortHead k="name" sort={sort} href={sortHrefs.name}>Candidate</SortHead>
                  <SortHead k="score" sort={sort} href={sortHrefs.score}>Score</SortHead>
                  <SortHead k="date" sort={sort} href={sortHrefs.date}>Completed</SortHead>
                  {criteria.map((c) => (
                    <SortHead key={c.key} k={c.key} sort={sort} href={sortHrefs[c.key]} className="w-24 border-b border-uk-line px-3 py-3 text-left align-bottom text-xs font-medium normal-case leading-tight text-uk-muted" title={`${c.label}${c.weight !== null ? ` (${c.weight}% of the score)` : ""}: sort best first, not covered last`}>
                      {c.label}
                    </SortHead>
                  ))}
                  <th scope="col" className={th}>Test</th>
                  <th scope="col" className={th}>Warnings</th>
                  <th scope="col" className={th}>HR decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-uk-line">
                {rows.map((r) => {
                  const on = picked.includes(r.id);
                  return (
                    <tr key={r.id} className={on ? "bg-uk-blue/5" : ""}>
                      <td className={td}>
                        <input type="checkbox" checked={on} disabled={!on && picked.length >= MAX} onChange={() => toggle(r.id)} aria-label={`Compare ${r.name}`} className="h-4 w-4 accent-[var(--uk-blue)]" />
                      </td>
                      <td className={`${td} font-semibold tabular-nums text-uk-muted`}>{r.rank}</td>
                      <td className={td}>
                        <Link href={`/admin/ai-interviews/${r.id}`} className="font-semibold text-uk-heading hover:text-uk-blue hover:underline">{r.name}</Link>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          <TypeBadge type={r.type} />
                          {r.needsReview && <NeedsReviewBadge />}
                          {r.status !== "completed" && <span className="text-xs text-amber-700 dark:text-amber-300">Unfinished</span>}
                          {r.applicationStatus && <ApplicationStatusBadge status={r.applicationStatus} />}
                        </span>
                      </td>
                      <td className={td}>
                        <Overall r={r} />
                        {r.coverage < 100 && <span className="block text-[11px] text-uk-muted">{r.coverage}% covered</span>}
                      </td>
                      <td className={`${td} text-xs text-uk-muted`}>{when(r.completedAt)}</td>
                      {criteria.map((c) => <td key={c.key} className={td}><ScoreCell score={r.scores[c.key]} /></td>)}
                      <td className={`${td} whitespace-nowrap`}>{r.mcq ? `${r.mcq.correct}/${r.mcq.total}` : "—"}</td>
                      <td className={td}>{r.flagCount ? <span className="text-amber-700 dark:text-amber-300">{r.flagCount}</span> : <span className="text-uk-muted">0</span>}</td>
                      <td className={td}><DecisionBadge d={r.decision} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
