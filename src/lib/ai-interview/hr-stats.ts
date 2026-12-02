import "server-only";
import { hasDatabaseUrl } from "@/lib/db/client";
import { col } from "./store";
import { aiResultOf, agreesWith, currentDecisionOf, isLinkOpened, isNoShow, type CurrentDecision } from "./hr-view";
import { RECOMMENDATIONS, type ExperienceType, type Recommendation } from "./types";

// GrowthValley's AI dashboard and pipeline numbers (GET /stats and /overview there),
// for one role or all. Read-only. Counted in memory over the newest 20,000
// interviews: one row per applicant (their latest attempt; a retake replaces the
// earlier one), interviews cancelled before they were started left out.

const LIMIT = 20_000;
const PEOPLE = (by: string) => !!by && !/^(automation|system)$/i.test(by);

type Row = {
  _id: string;
  applicationId: string;
  attempt?: number;
  position: string;
  experienceType: ExperienceType;
  status: string;
  createdAt: Date;
  startedAt?: Date;
  completedAt?: Date;
  linkOpenedAt?: Date;
  consent?: { at: Date } | null;
  deviceCheck?: { at: Date };
  accommodation?: { requestedAt: Date };
  needsReview?: boolean;
  evaluation?: { state?: string; result?: { overall?: number; passingScore?: number; recommendation?: Recommendation; insufficient?: boolean; result?: string } };
  hr?: { current?: { decision: CurrentDecision; by?: string } | null; decisions?: { kind: string; by?: string }[]; recommendationOverride?: Recommendation };
};

export type Agreement = { pairs: number; agree: number; rate: number | null };
export type RoleStats = { position: string; invited: number; completed: number; noShow: number; avgScore: number | null; passRate: number | null; agreement: Agreement };
export type AiDashboard = {
  counts: { invited: number; notStarted: number; inProgress: number; completed: number; noShow: number; expired: number };
  scored: number;
  averageScore: number | null;
  passRate: number | null;
  needsReview: number;
  agreement: Agreement;
  recommendations: Record<Recommendation, number>;
  byType: Record<ExperienceType, { count: number; scored: number; avgScore: number | null }>;
  perRole: RoleStats[];
  funnel: { key: string; label: string; count: number }[];
  roles: { position: string; total: number }[];
  truncated: boolean;
  dbError?: string;
};

// Whole numbers, as GrowthValley's dashboard.
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : null);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every finished evaluation counts as scored, "too few answers" too (GrowthValley: pass rate = passes / all scored). */
function summarise(rows: Row[]) {
  const scores: number[] = [];
  let pass = 0;
  let scored = 0;
  let pairs = 0;
  let agree = 0;
  for (const r of rows) {
    const res = aiResultOf(r);
    const overall = r.evaluation?.result?.overall;
    if (res) scored++;
    if (res && typeof overall === "number") scores.push(overall);
    if ((res === "pass" || res === "fail") && typeof overall === "number") {
      if (res === "pass") pass++;
      const dec = currentDecisionOf(r);
      const rec = r.evaluation?.result?.recommendation;
      if (dec && rec && PEOPLE(dec.by)) {
        pairs++;
        if (agreesWith[rec] === dec.decision) agree++;
      }
    }
  }
  return { scores, pass, scored, agreement: { pairs, agree, rate: pct(agree, pairs) } };
}

export async function aiDashboard(position = ""): Promise<AiDashboard> {
  const empty: AiDashboard = {
    counts: { invited: 0, notStarted: 0, inProgress: 0, completed: 0, noShow: 0, expired: 0 },
    scored: 0, averageScore: null, passRate: null, needsReview: 0, agreement: { pairs: 0, agree: 0, rate: null },
    recommendations: Object.fromEntries(RECOMMENDATIONS.map((k) => [k, 0])) as Record<Recommendation, number>,
    byType: { fresher: { count: 0, scored: 0, avgScore: null }, experienced: { count: 0, scored: 0, avgScore: null } },
    perRole: [], funnel: [], roles: [], truncated: false,
  };
  if (!hasDatabaseUrl()) return { ...empty, dbError: "MONGODB_URI is not set." };
  try {
    const docs = (await col()
      .find({ status: { $ne: "unscheduled" } }, {
        projection: {
          applicationId: 1, attempt: 1, position: 1, experienceType: 1, status: 1, createdAt: 1, startedAt: 1, completedAt: 1, linkOpenedAt: 1, "consent.at": 1, "deviceCheck.at": 1,
          "accommodation.requestedAt": 1, needsReview: 1, "evaluation.state": 1, "evaluation.result.overall": 1, "evaluation.result.passingScore": 1,
          "evaluation.result.recommendation": 1, "evaluation.result.insufficient": 1, "evaluation.result.result": 1, "hr.current": 1, "hr.decisions.kind": 1, "hr.decisions.by": 1,
          "hr.recommendationOverride": 1,
        },
      })
      .sort({ createdAt: -1 })
      .limit(LIMIT + 1)
      .toArray()) as unknown as Row[];
    const truncated = docs.length > LIMIT;
    // One row per applicant (latest attempt); cancelled before starting left out.
    const latest = new Map<string, Row>();
    for (const d of docs.slice(0, LIMIT)) {
      if (d.status === "cancelled" && !d.startedAt) continue;
      const cur = latest.get(d.applicationId);
      if (!cur || (d.attempt ?? 1) > (cur.attempt ?? 1)) latest.set(d.applicationId, d);
    }
    const all = [...latest.values()];
    const roleTotals = new Map<string, number>();
    for (const r of all) roleTotals.set(r.position, (roleTotals.get(r.position) ?? 0) + 1);
    const roles = [...roleTotals.entries()].map(([p, total]) => ({ position: p, total })).sort((a, b) => b.total - a.total || a.position.localeCompare(b.position));
    const rx = position.trim() ? new RegExp(`^${escapeRegex(position.trim())}$`, "i") : null;
    const rows = rx ? all.filter((r) => rx.test(r.position)) : all;

    const counts = {
      invited: rows.length,
      notStarted: rows.filter((r) => !r.startedAt && ["scheduled", "accommodation"].includes(r.status)).length,
      inProgress: rows.filter((r) => r.status === "in_progress" || r.status === "interrupted").length,
      completed: rows.filter((r) => r.status === "completed").length,
      noShow: rows.filter((r) => isNoShow(r)).length,
      expired: rows.filter((r) => r.status === "expired" || r.status === "missed").length,
    };
    const s = summarise(rows);
    const recommendations = { ...empty.recommendations };
    for (const r of rows) {
      const rec = r.evaluation?.state === "done" ? r.evaluation.result?.recommendation : undefined;
      if (rec && rec in recommendations) recommendations[rec]++;
    }
    const byType = {} as AiDashboard["byType"];
    for (const t of ["fresher", "experienced"] as const) {
      const sub = rows.filter((r) => r.experienceType === t);
      const st = summarise(sub);
      byType[t] = { count: sub.length, scored: st.scored, avgScore: avg(st.scores) };
    }
    const perRoleMap = new Map<string, Row[]>();
    for (const r of rows) perRoleMap.set(r.position, [...(perRoleMap.get(r.position) ?? []), r]);
    const perRole = [...perRoleMap.entries()]
      .map(([p, list]) => {
        const st = summarise(list);
        return {
          position: p, invited: list.length, completed: list.filter((r) => r.completedAt || r.status === "completed").length, noShow: list.filter((r) => isNoShow(r)).length,
          avgScore: avg(st.scores), passRate: pct(st.pass, st.scored), agreement: st.agreement,
        };
      })
      .sort((a, b) => b.invited - a.invited);
    // Opened: linkOpenedAt when the interview page recorded it, else consent / device check / start / accommodation.
    const opened = rows.filter((r) => isLinkOpened(r)).length;
    const started = rows.filter((r) => r.startedAt).length;
    const scoredAny = rows.filter((r) => r.evaluation?.state === "done").length;
    const decided = rows.filter((r) => currentDecisionOf(r)).length;
    return {
      counts,
      scored: s.scored,
      averageScore: avg(s.scores),
      passRate: pct(s.pass, s.scored),
      needsReview: rows.filter((r) => r.needsReview).length,
      agreement: s.agreement,
      recommendations,
      byType,
      perRole,
      funnel: [
        { key: "invited", label: "Invited", count: rows.length },
        { key: "opened", label: "Opened", count: opened },
        { key: "started", label: "Started", count: started },
        { key: "completed", label: "Completed", count: counts.completed },
        { key: "scored", label: "Scored", count: scoredAny },
        { key: "decided", label: "Decided", count: decided },
      ],
      roles,
      truncated,
    };
  } catch (e) {
    return { ...empty, dbError: e instanceof Error ? e.message : "Could not read interviews." };
  }
}
