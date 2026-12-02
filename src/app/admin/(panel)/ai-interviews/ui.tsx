import { BarChart3, CircleAlert } from "lucide-react";
import Link from "@/components/site/intent-link";
import type { AiDashboard } from "@/lib/ai-interview/hr-stats";
import {
  experienceTypeLabel, interviewStatusLabel, recommendationLabel,
  type ExperienceType, type InterviewStatus, type Recommendation,
} from "@/lib/ai-interview/types";

// Small pieces shared by the AI interview admin pages. Statuses and
// recommendations always show a text label next to the colour.

const statusTone: Record<InterviewStatus, string> = {
  unscheduled: "bg-uk-surface-2 text-uk-body",
  scheduled: "bg-uk-blue/12 text-uk-blue",
  accommodation: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  in_progress: "bg-uk-blue/12 text-uk-blue",
  interrupted: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  completed: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  missed: "bg-red-500/12 text-red-700 dark:text-red-300",
  expired: "bg-red-500/12 text-red-700 dark:text-red-300",
  cancelled: "bg-uk-surface-2 text-uk-muted",
};

/** withdrawn: "Withdrawn" (the candidate withdrew consent); retaken: "Replaced by retake". */
export function StatusBadge({ status, withdrawn = false, retaken = false }: { status: InterviewStatus; withdrawn?: boolean; retaken?: boolean }) {
  const label = status === "cancelled" && withdrawn ? "Withdrawn" : status === "cancelled" && retaken ? "Replaced by retake" : interviewStatusLabel[status];
  const tone = status === "cancelled" && withdrawn ? "bg-red-500/12 text-red-700 dark:text-red-300" : status === "cancelled" && retaken ? "bg-uk-blue/10 text-uk-blue" : statusTone[status];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>;
}

const recTone: Record<Recommendation, string> = {
  strongly_recommended: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  recommended: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  hold: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  not_recommended: "bg-red-500/12 text-red-700 dark:text-red-300",
};

export function RecommendationBadge({ rec, overridden }: { rec: Recommendation | null; overridden?: boolean }) {
  if (!rec) return <span className="text-xs text-uk-muted">—</span>;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${recTone[rec]}`}>
      {recommendationLabel[rec]}
      {overridden && <span className="font-normal opacity-80">(HR)</span>}
    </span>
  );
}

export const ExperienceBadge = ({ type }: { type: ExperienceType }) => (
  <span className="inline-flex rounded-full border border-uk-line px-2 py-0.5 text-xs text-uk-body">{experienceTypeLabel[type]}</span>
);

/** A 0–100 score as a number and a thin bar. */
export function Score({ value, passing }: { value: number | null | undefined; passing?: number }) {
  if (typeof value !== "number") return <span className="text-xs text-uk-muted">—</span>;
  const below = typeof passing === "number" && value < passing;
  return (
    <span className="inline-flex items-center gap-2" title={passing !== undefined ? `Passing score ${passing}` : undefined}>
      <span className="font-heading text-sm font-bold tabular-nums text-uk-heading">{value}</span>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-uk-surface-2" aria-hidden>
        <span className={`block h-full rounded-full ${below ? "bg-uk-muted" : "bg-uk-blue"}`} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
      </span>
    </span>
  );
}

/** The company time zone (AI interview settings), as last read on this server (settings-store keeps it current); India time until then. */
export const companyZone = (): string => (globalThis as { _aiCompanyTz?: string })._aiCompanyTz || "Asia/Kolkata";

/** A date in the company time zone (AI interview settings → Company time zone). Server components only. */
export const fmt = (d: Date | null | undefined, timeZone = companyZone()) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export function DbError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/**
 * Horizontal bars for one measure across categories (one hue, values printed
 * beside each bar, so the chart reads without colour). Each bar has a hover
 * title, and the numbers are in the markup for screen readers.
 */
export function BarList({ rows, unit = "", empty = "No data yet." }: { rows: { label: string; value: number; hint?: string }[]; unit?: string; empty?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length || rows.every((r) => r.value === 0)) return <p className="py-6 text-center text-sm text-uk-muted">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm" title={`${r.label}: ${r.value}${unit}${r.hint ? ` · ${r.hint}` : ""}`}>
          <span className="truncate text-uk-body">{r.label}</span>
          <span className="h-3 rounded-r bg-uk-surface-2" aria-hidden>
            <span className="block h-full rounded-r bg-uk-blue" style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 4 : 0 }} />
          </span>
          <span className="tabular-nums font-medium text-uk-heading">
            {r.value}
            {unit}
            {r.hint && <span className="ml-1 font-normal text-uk-muted">{r.hint}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export const Panel = ({ title, children, action, className }: { title: string; children: React.ReactNode; action?: React.ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-uk-line bg-uk-card p-5${className ? ` ${className}` : ""}`}>
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="font-heading text-base font-semibold text-uk-heading">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

/**
 * Funnel of the AI interviews (one role or all): Invited → Opened → Started → Completed → Scored →
 * Decided, with the completion rate, average AI score, pass rate, "Needs review" and no-shows
 * (GrowthValley's AiPipelineOverview). `list(extra)`: the interview list with these filters.
 */
export function PipelineOverview({ d, role, list }: { d: AiDashboard; role: string; list: (extra?: Record<string, string>) => string }) {
  const invited = d.funnel[0]?.count ?? 0;
  const pct = (n: number) => (invited ? `${Math.round((n / invited) * 100)}%` : "–");
  const stats: [string, string, string][] = [
    ["Completion rate", invited ? pct(d.counts.completed) : "–", "completed of invited"],
    ["Average AI score", d.averageScore === null ? "–" : `${d.averageScore}/100`, "of scored interviews"],
    ["Pass rate", d.passRate === null ? "–" : `${d.passRate}%`, "above the passing score"],
  ];
  return (
    <section aria-labelledby="ai-pipeline" className="mb-4 rounded-2xl border border-uk-line bg-uk-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ai-pipeline" className="flex items-center gap-2 font-heading text-base font-semibold text-uk-heading">
          <BarChart3 className="h-4 w-4 text-uk-blue" /> Pipeline {role ? "for this role" : "(all roles)"}
        </h2>
        <span className="flex flex-wrap items-baseline gap-x-3 text-xs text-uk-muted">
          Cancelled before starting and replaced (retaken) interviews are left out.
          <Link href={`/admin/ai-interviews${role ? `?${new URLSearchParams({ role })}` : ""}`} className="font-semibold text-uk-blue hover:underline">Open the dashboard</Link>
        </span>
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Interview stages">
        {d.funnel.map((f, n) => (
          <li key={f.key} className="rounded-lg border border-uk-line bg-uk-surface-2 px-3 py-2">
            <span className="block text-xs font-medium text-uk-muted">{f.label}</span>
            <span className="block font-heading text-lg font-bold tabular-nums text-uk-heading">{f.count}</span>
            <span className="block text-[11px] text-uk-muted">{n === 0 ? "all" : `${pct(f.count)} of invited`}</span>
          </li>
        ))}
      </ol>
      <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(([l, v, h]) => (
          <div key={l} className="min-w-0">
            <dt className="text-xs font-semibold uppercase tracking-wider text-uk-muted">{l}</dt>
            <dd className="mt-0.5 font-heading text-xl font-bold tabular-nums text-uk-heading">{v}</dd>
            <dd className="text-xs text-uk-muted">{h}</dd>
          </div>
        ))}
        <div className="min-w-0">
          <dt className="text-xs font-semibold uppercase tracking-wider text-uk-muted">Needs review</dt>
          <dd className="mt-0.5 font-heading text-xl font-bold tabular-nums text-uk-heading">{d.needsReview}</dd>
          {d.needsReview > 0 && <dd><Link href={list({ result: "review" })} className="text-xs font-semibold text-uk-blue underline">Show them</Link></dd>}
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold uppercase tracking-wider text-uk-muted">No-shows</dt>
          <dd className="mt-0.5 font-heading text-xl font-bold tabular-nums text-uk-heading">{d.counts.noShow}</dd>
          <dd className="text-xs text-uk-muted">
            expired, never started
            {d.counts.noShow > 0 && <> · <Link href={list({ result: "no_show" })} className="font-semibold text-uk-blue underline">Show them</Link></>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
