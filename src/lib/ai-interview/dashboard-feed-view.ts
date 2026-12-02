import { currentDecisionOf, type CurrentDecision } from "./hr-view.ts";

// The AI dashboard's score histogram and "Recent activity" (GrowthValley's
// buildStats: histogram and activity), the pure part (tests). The histogram
// counts one interview per applicant (the latest attempt), leaving out
// interviews cancelled before they started.
export const HISTOGRAM_BUCKETS = ["0-9", "10-19", "20-29", "30-39", "40-49", "50-59", "60-69", "70-79", "80-89", "90-100"] as const;
export const bucketOf = (score: number) => Math.min(9, Math.max(0, Math.floor(score / 10)));

export type ActivityEvent =
  | { type: "invited"; at: string; interview: string; candidateName: string; position: string }
  | { type: "completed"; at: string; interview: string; candidateName: string; position: string; score: number | null }
  | { type: "decided"; at: string; interview: string; candidateName: string; position: string; decision: CurrentDecision; by: string };

export type FeedRow = {
  _id: string;
  applicationId: string;
  attempt?: number;
  position: string;
  status: string;
  candidate?: { name?: string };
  createdAt?: Date;
  startedAt?: Date;
  completedAt?: Date;
  evaluation?: { state?: string; result?: { overall?: number } };
  hr?: Parameters<typeof currentDecisionOf>[0]["hr"];
};

/** Pure (tests): the histogram and the last 10 events from the rows. */
export function feedOf(rows: FeedRow[]): { histogram: { bucket: string; count: number }[]; scored: number; activity: ActivityEvent[] } {
  const latest = new Map<string, FeedRow>();
  for (const r of rows) {
    if (r.status === "cancelled" && !r.startedAt) continue;
    const cur = latest.get(r.applicationId);
    if (!cur || (r.attempt ?? 1) > (cur.attempt ?? 1)) latest.set(r.applicationId, r);
  }
  const ready = (r: FeedRow) => r.evaluation?.state === "done" && typeof r.evaluation.result?.overall === "number";
  const histogram = HISTOGRAM_BUCKETS.map((bucket) => ({ bucket: bucket as string, count: 0 }));
  let scored = 0;
  for (const r of latest.values()) {
    if (!ready(r)) continue;
    histogram[bucketOf(r.evaluation!.result!.overall!)].count++;
    scored++;
  }
  const events: ActivityEvent[] = [];
  for (const r of rows) {
    const base = { interview: String(r._id), candidateName: r.candidate?.name ?? "", position: r.position };
    if (r.createdAt) events.push({ type: "invited", at: new Date(r.createdAt).toISOString(), ...base });
    if (r.completedAt) events.push({ type: "completed", at: new Date(r.completedAt).toISOString(), ...base, score: ready(r) ? r.evaluation!.result!.overall! : null });
    const d = currentDecisionOf(r);
    if (d?.at) events.push({ type: "decided", at: d.at.toISOString(), ...base, decision: d.decision, by: d.by });
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { histogram, scored, activity: events.slice(0, 10) };
}

