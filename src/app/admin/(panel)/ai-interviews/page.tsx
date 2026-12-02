import Link from "@/components/site/intent-link";
import { CheckCircle2, CircleCheck, Gauge, Hourglass, Percent, Send, TimerOff, UserCog, UserX } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { StatCard } from "@/components/admin/stat-card";
import { requireAdmin } from "@/lib/admin-session";
import { aiDashboard } from "@/lib/ai-interview/hr-stats";
import { dashboardFeed } from "@/lib/ai-interview/dashboard-feed";
import { currentDecisionLabel } from "@/lib/ai-interview/hr-view";
import type { Recommendation } from "@/lib/ai-interview/types";
import { AutoSubmitForm } from "./compare/compare-table";
import { DbError, Panel, fmt } from "./ui";

export const metadata = { title: "AI dashboard" };
export const dynamic = "force-dynamic";

// GrowthValley's short recommendation names on the dashboard.
const REC_ROWS: [Recommendation, string][] = [
  ["strongly_recommended", "Strong yes"],
  ["recommended", "Yes"],
  ["hold", "Maybe"],
  ["not_recommended", "No"],
];

/** Scores of the scored interviews in ten 10-point buckets: one hue, each count written above its bar (GrowthValley's Histogram). */
function Histogram({ data, scored }: { data: { bucket: string; count: number }[]; scored: number }) {
  const W = 600;
  const H = 220;
  const top = 28;
  const bottom = 30;
  const plotH = H - top - bottom;
  const max = Math.max(1, ...data.map((d) => d.count));
  const slot = W / data.length;
  const barW = slot - 6;
  const summary = data.map((d) => `${d.bucket}: ${d.count}`).join(", ");
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-labelledby="hist-title hist-desc" data-testid="score-histogram">
        <title id="hist-title">AI score distribution</title>
        <desc id="hist-desc">{`Number of scored interviews per score range (${scored} scored): ${summary}.`}</desc>
        <line x1="0" x2={W} y1={top + plotH} y2={top + plotH} className="stroke-uk-line" strokeWidth="1" />
        {data.map((d, n) => {
          const h = d.count ? Math.max(3, (d.count / max) * plotH) : 0;
          const x = n * slot + 3;
          const y = top + plotH - h;
          return (
            <g key={d.bucket}>
              <title>{`${d.bucket}: ${d.count} interview${d.count === 1 ? "" : "s"}`}</title>
              <rect x={n * slot} y={top} width={slot} height={plotH} fill="transparent" />
              {h > 0 && <rect x={x} y={y} width={barW} height={h} rx="4" className="fill-uk-blue" />}
              <text x={x + barW / 2} y={y - 6} textAnchor="middle" className="fill-uk-body text-[18px] font-semibold tabular-nums">{d.count}</text>
              <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="fill-uk-muted text-[15px]">{d.bucket}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 text-xs text-uk-muted">AI score (out of 100) → number of interviews</figcaption>
    </figure>
  );
}

/** Horizontal bars, one hue, the value written next to each (label · bar · value); null shows "–" (GrowthValley's HBars). */
function HBars({ rows, max, testid, unit = "" }: { rows: { key: string; label: string; value: number | null; extra?: string }[]; max?: number; testid: string; unit?: string }) {
  const top = Math.max(1, max ?? Math.max(0, ...rows.map((r) => r.value ?? 0)));
  return (
    <ul className="space-y-3" data-testid={testid}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate text-uk-body" title={r.label}>{r.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-uk-surface-2" aria-hidden>
            {(r.value ?? 0) > 0 && <span className="block h-full rounded-full bg-uk-blue" style={{ width: `${Math.min(100, ((r.value ?? 0) / top) * 100)}%` }} />}
          </span>
          <span className="min-w-12 text-right font-semibold tabular-nums text-uk-heading">
            {r.value === null ? "–" : `${r.value}${unit}`}
            {r.extra && <span className="block text-[11px] font-normal text-uk-muted">{r.extra}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** AI dashboard: numbers, charts, by role and recent activity (GrowthValley's AiDashboard). */
export default async function AiInterviewsDashboard({ searchParams }: { searchParams: Promise<{ role?: string }> }) {
  await requireAdmin("ai-interviews");
  const role = ((await searchParams).role ?? "").trim().slice(0, 150);
  const [d, feed] = await Promise.all([aiDashboard(role), dashboardFeed(role)]);
  const c = d.counts;
  const list = (extra: Record<string, string> = {}) => `/admin/ai-interviews/schedule?${new URLSearchParams({ ...(role ? { position: role } : {}), ...extra })}`;
  const pctText = (v: number | null) => (v === null ? "–" : `${v}%`);
  const scoreText = (v: number | null) => (v === null ? "–" : `${v}/100`);

  return (
    <>
      {/* GrowthValley's AI dashboard (AiDashboard.jsx): the role menu beside the title, the numbers, the charts, by role and recent activity. */}
      <PageHeader
        title="AI dashboard"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews/schedule" }, { label: "AI dashboard" }]}
        description="How the AI interviews are going: who took them, how they scored, and how often HR's decisions follow the AI."
        action={
          <AutoSubmitForm className="w-full sm:w-72">
            <label className="block text-xs font-semibold text-uk-muted">
              Role
              <select name="role" defaultValue={role} className="mt-1 block h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body">
                <option value="">All roles</option>
                {d.roles.map((r) => <option key={r.position} value={r.position}>{r.position} ({r.total})</option>)}
              </select>
            </label>
          </AutoSubmitForm>
        }
      />

      <DbError message={(d.dbError || feed.dbError) && `Could not load the dashboard (${d.dbError || feed.dbError}).`} />
      {d.truncated && <p className="mb-4 text-sm text-amber-700 dark:text-amber-300">Only the newest 20,000 interviews are counted.</p>}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7" data-testid="kpis">
        <StatCard label="Invited" value={c.invited} icon={Send} hint={`${c.notStarted} not started yet`} href={list()} />
        <StatCard label="In progress" value={c.inProgress} icon={Hourglass} href={list({ status: "in_progress" })} />
        <StatCard label="Completed" value={c.completed} icon={CheckCircle2} href={list({ status: "completed" })} />
        <StatCard label="No-show" value={c.noShow} icon={UserX} hint="expired, never started" href={list({ result: "no_show" })} />
        <StatCard label="Expired" value={c.expired} icon={TimerOff} hint="incl. no-shows" href={list({ status: "expired" })} />
        <StatCard label="Avg AI score" value={scoreText(d.averageScore)} icon={Gauge} hint={`${d.scored} scored`} />
        <StatCard label="Pass rate" value={pctText(d.passRate)} icon={Percent} hint="of scored, above passing" />
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title="AI score distribution">
          <p className="-mt-3 mb-3 text-xs text-uk-muted">{feed.scored ? `${feed.scored} scored interview${feed.scored === 1 ? "" : "s"}, in 10-point ranges.` : "No scored interviews yet."}</p>
          <Histogram data={feed.histogram} scored={feed.scored} />
        </Panel>
        <Panel title="AI and HR agreement">
          <p className="-mt-3 mb-4 text-xs text-uk-muted">How often HR&apos;s own decision went the same way as the AI&apos;s recommendation.</p>
          <p className="font-heading text-4xl font-bold tabular-nums text-uk-heading" data-testid="agreement-rate">{pctText(d.agreement.rate)}</p>
          <p className="mt-1 text-sm text-uk-body">{d.agreement.pairs ? `${d.agreement.agree} of ${d.agreement.pairs} decided interviews agree` : "No interviews with both an AI score and an HR decision yet."}</p>
          <p className="mt-3 text-xs leading-relaxed text-uk-muted">
            Counts interviews with a ready AI score and a decision made by a person (not by an automation rule). They agree when the AI said <strong>Strong yes / Yes</strong> and HR chose <strong>{currentDecisionLabel.next_round}</strong>, <strong>Maybe</strong> and <strong>{currentDecisionLabel.hold}</strong>, or <strong>No</strong> and <strong>{currentDecisionLabel.reject}</strong>. A low rate is worth a look: the questions, the scoring weights or the passing score may need changing.
          </p>
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Panel title="AI recommendations">
          <p className="-mt-3 mb-4 text-xs text-uk-muted">Interviews with a ready AI score, by the AI&apos;s suggestion.</p>
          <HBars testid="recommendations" rows={REC_ROWS.map(([k, label]) => ({ key: k, label, value: d.recommendations[k] ?? 0 }))} />
        </Panel>
        <Panel title="Freshers and experienced">
          <p className="-mt-3 mb-4 text-xs text-uk-muted">Average AI score of each interview type.</p>
          <HBars
            testid="by-type"
            max={100}
            unit="/100"
            rows={(["fresher", "experienced"] as const).map((t) => ({ key: t, label: t === "fresher" ? "Freshers" : "Experienced", value: d.byType[t].avgScore, extra: `${d.byType[t].count} invited · ${d.byType[t].scored} scored` }))}
          />
        </Panel>
      </div>

      <section aria-labelledby="by-role" className="mb-6 rounded-2xl border border-uk-line bg-uk-card p-5">
        <h2 id="by-role" className="font-heading text-base font-semibold text-uk-heading">By role</h2>
        <p className="mt-0.5 text-xs text-uk-muted">Cancelled before starting and replaced (retaken) interviews are left out.</p>
        {d.perRole.length === 0 ? (
          <p className="py-6 text-center text-sm text-uk-muted">No AI interviews yet.</p>
        ) : (
          <div className="-mx-5 mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm" data-testid="per-role">
              <thead>
                <tr className="border-b border-uk-line text-left text-xs uppercase tracking-wide text-uk-muted">
                  <th scope="col" className="px-5 py-2 font-medium">Role</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Invited</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Completed</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">No-show</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Avg score</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Pass rate</th>
                  <th scope="col" className="px-5 py-2 text-right font-medium">AI–HR agreement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-uk-line tabular-nums">
                {d.perRole.map((j) => (
                  <tr key={j.position}>
                    <th scope="row" className="px-5 py-2 text-left font-medium text-uk-heading">
                      <Link href={`/admin/ai-interviews?${new URLSearchParams({ role: j.position })}`} className="hover:text-uk-blue hover:underline">{j.position || "Untitled role"}</Link>
                    </th>
                    <td className="px-3 py-2 text-right">{j.invited}</td>
                    <td className="px-3 py-2 text-right">{j.completed}</td>
                    <td className="px-3 py-2 text-right">{j.noShow}</td>
                    <td className="px-3 py-2 text-right">{scoreText(j.avgScore)}</td>
                    <td className="px-3 py-2 text-right">{pctText(j.passRate)}</td>
                    <td className="px-5 py-2 text-right">
                      {pctText(j.agreement.rate)}
                      {j.agreement.pairs > 0 && <span className="block text-[11px] text-uk-muted">{j.agreement.agree} of {j.agreement.pairs}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Panel title="Recent activity">
        <p className="-mt-3 mb-3 text-xs text-uk-muted">The last 10 invitations, completed interviews and HR decisions.</p>
        {feed.activity.length === 0 ? (
          <p className="text-sm text-uk-muted">Nothing yet.</p>
        ) : (
          <ol className="divide-y divide-uk-line" data-testid="activity">
            {feed.activity.map((a, n) => {
              const Icon = a.type === "invited" ? Send : a.type === "completed" ? CircleCheck : UserCog;
              const label = a.type === "invited" ? "Invited" : a.type === "completed" ? "Completed the interview" : "HR decision";
              return (
                <li key={`${a.interview}-${a.type}-${n}`} className="flex items-start gap-3 py-2.5 text-sm">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-uk-blue" />
                  <span className="min-w-0 flex-1">
                    <Link href={`/admin/ai-interviews/${a.interview}`} className="font-semibold text-uk-heading hover:text-uk-blue hover:underline">{a.candidateName}</Link>
                    <span className="text-uk-body">
                      {" "}· {label}
                      {a.type === "completed" && (a.score !== null ? ` · AI score ${a.score}/100` : " · not scored yet")}
                      {a.type === "decided" && `: ${currentDecisionLabel[a.decision]}${a.by ? ` (by ${a.by})` : ""}`}
                    </span>
                    <span className="block text-xs text-uk-muted">{a.position} · {fmt(new Date(a.at))}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </Panel>
    </>
  );
}
