import "server-only";
import { getDb } from "@/lib/db/client";
import { journeyOf, stageOf, type StepState } from "@/lib/hiring-journey";
import { currentInterview } from "@/lib/interview-calendar";
import type { Application } from "@/lib/applications-store";
import type { AiListFilters, AiSummary } from "@/lib/applications-ai-shared";

// The latest AI interview of each application for the applicant lists and the export (as
// GrowthValley's services/applicationAiSummary.js): filters "AI score from", "AI result",
// "Recording" and the sort "Highest AI score". Worked out at query time with a $lookup on the
// AI interviews; nothing is stored on the application. READ-ONLY: the AI interview collections
// ("aiInterviews", "aiInterviewRecordings") and the Round 2 bookings ("round2Bookings") belong
// to the AI interview / Round 2 code and are only read here.
//
// "Latest" = the newest attempt; one cancelled before it was started counts only when there is
// no other. The score is the overall AI score (0–100) of a finished evaluation; "pass" / "fail"
// compare it with the interview's passing score.

const AI = "aiInterviews";
const RECORDINGS = "aiInterviewRecordings";
const BOOKINGS = "round2Bookings";

const latestPipeline = [
  { $addFields: { _uc: { $cond: [{ $and: [{ $eq: ["$status", "cancelled"] }, { $eq: [{ $ifNull: ["$startedAt", null] }, null] }] }, 1, 0] } } },
  { $sort: { _uc: 1, attempt: -1, createdAt: -1, _id: -1 } },
  { $limit: 1 },
  {
    $project: {
      applicationId: 1, status: 1, needsReview: 1, mode: 1, "schedule.startsAt": 1,
      "evaluation.state": 1, "evaluation.result.overall": 1, "evaluation.result.passingScore": 1,
      "evaluation.result.recommendation": 1, "evaluation.result.result": 1, "evaluation.result.insufficient": 1,
      "hr.decisions": { $slice: ["$hr.decisions", -1] }, "hr.recommendationOverride": 1,
      "recording.chunks": 1, "recording.deletedAt": 1,
    },
  },
];

const scoreExpr = { $cond: [{ $and: [{ $eq: ["$ai.evaluation.state", "done"] }, { $isNumber: "$ai.evaluation.result.overall" }] }, "$ai.evaluation.result.overall", null] };

/** Adds `ai` (latest interview or null), `aiScore`, `aiResult` and `aiRecording` to each application. */
export const aiLookupStages = (): Record<string, unknown>[] => [
  { $lookup: { from: AI, localField: "_id", foreignField: "applicationId", pipeline: latestPipeline, as: "_ai" } },
  { $addFields: { ai: { $ifNull: [{ $first: "$_ai" }, null] } } },
  {
    $addFields: {
      aiScore: scoreExpr,
      aiResult: {
        $switch: {
          branches: [
            { case: { $eq: ["$ai", null] }, then: "none" },
            {
              case: { $and: [{ $eq: ["$ai.evaluation.state", "done"] }, { $or: [{ $eq: ["$ai.evaluation.result.result", "insufficient"] }, { $eq: ["$ai.evaluation.result.insufficient", true] }] }] },
              then: "insufficient",
            },
            {
              case: { $and: [{ $eq: ["$ai.evaluation.state", "done"] }, { $isNumber: "$ai.evaluation.result.overall" }] },
              then: { $cond: [{ $gte: ["$ai.evaluation.result.overall", { $ifNull: ["$ai.evaluation.result.passingScore", 0] }] }, "pass", "fail"] },
            },
          ],
          default: "unscored",
        },
      },
      aiRecording: {
        $cond: [{ $and: [{ $gt: [{ $ifNull: ["$ai.recording.chunks", 0] }, 0] }, { $eq: [{ $ifNull: ["$ai.recording.deletedAt", null] }, null] }] }, "has", "none"],
      },
    },
  },
  { $project: { _ai: 0 } },
];

/** The Mongo match for the AI filters, or null when none is set. */
export function aiMatchOf(f: AiListFilters = {}): Record<string, unknown> | null {
  const m: Record<string, unknown> = {};
  const min = Number(f.aiMin);
  // As in the AI interviews list: a minimum of 0 means "any".
  if (Number.isFinite(min) && min > 0) m.aiScore = { $ne: null, $gte: Math.min(100, min) };
  if (f.aiResult) m.aiResult = f.aiResult;
  if (f.aiRecording) m.aiRecording = f.aiRecording;
  return Object.keys(m).length ? m : null;
}

export const sortsByAi = (f: AiListFilters = {}) => f.sort === "ai_score";

type RecRow = { _id: { i: string; s: number }; chunks: number; bytes: number; from: Date; to: Date };

/** interview id → its playable recording (parts, length, size), one query for a whole page. */
async function recordingSummaries(ids: string[]): Promise<Map<string, AiSummary["recording"]>> {
  const out = new Map<string, AiSummary["recording"]>();
  if (!ids.length) return out;
  const rows = await getDb()
    .collection(RECORDINGS)
    .aggregate<RecRow>([
      { $match: { interviewId: { $in: ids } } },
      { $group: { _id: { i: "$interviewId", s: "$segment" }, chunks: { $sum: 1 }, bytes: { $sum: "$size" }, from: { $min: "$at" }, to: { $max: "$at" } } },
      { $sort: { "_id.s": 1 } },
    ])
    .toArray();
  for (const r of rows) {
    const span = new Date(r.to).getTime() - new Date(r.from).getTime();
    // Chunks arrive every few seconds: the time between the first and the last, plus one chunk.
    const ms = span + (r.chunks > 1 ? span / (r.chunks - 1) : 0);
    const cur = out.get(r._id.i) ?? { parts: 0, segments: [], durationMs: 0, bytes: 0 };
    cur.parts += 1;
    cur.segments.push(r._id.s);
    cur.durationMs += Math.max(0, Math.round(ms));
    cur.bytes += r.bytes;
    out.set(r._id.i, cur);
  }
  return out;
}

type LatestDoc = {
  _id: string;
  applicationId: string;
  status: string;
  needsReview?: boolean;
  schedule?: { startsAt?: Date } | null;
  evaluation?: { state?: string; result?: { overall?: number; passingScore?: number; recommendation?: string; result?: string; insufficient?: boolean } };
  hr?: { decisions?: { kind: string }[]; recommendationOverride?: string };
  recording?: { chunks?: number; deletedAt?: Date };
};

const SCORING: Record<string, AiSummary["scoring"]> = { pending: "pending", running: "running", done: "ready", failed: "failed" };

function summaryOf(d: LatestDoc, rec: AiSummary["recording"] | undefined): AiSummary {
  const ev = d.evaluation ?? {};
  const r = ev.result ?? {};
  const done = ev.state === "done" && typeof r.overall === "number";
  const insufficient = ev.state === "done" && (r.result === "insufficient" || r.insufficient === true);
  const passing = typeof r.passingScore === "number" ? r.passingScore : null;
  const playable = !!d.recording?.chunks && !d.recording.deletedAt;
  return {
    id: String(d._id),
    status: d.status,
    scoring: SCORING[ev.state ?? ""] ?? null,
    score: done ? r.overall! : null,
    passing,
    result: insufficient ? "insufficient" : done ? (r.overall! >= (passing ?? 0) ? "pass" : "fail") : null,
    recommendation: ev.state === "done" ? d.hr?.recommendationOverride || r.recommendation || null : null,
    decision: d.hr?.decisions?.[d.hr.decisions.length - 1]?.kind ?? null,
    needsReview: !!d.needsReview,
    startsAt: d.schedule?.startsAt ?? null,
    recording: playable && rec?.parts ? rec : null,
  };
}

/** application id → its latest AI interview summary (missing: never had one). Never throws. */
export async function aiSummaries(appIds: string[]): Promise<Map<string, AiSummary>> {
  const out = new Map<string, AiSummary>();
  const ids = [...new Set(appIds.filter(Boolean))];
  if (!ids.length) return out;
  try {
    const docs = await getDb()
      .collection(AI)
      .aggregate<LatestDoc>([
        { $match: { applicationId: { $in: ids } } },
        ...latestPipeline.slice(0, 2),
        { $group: { _id: "$applicationId", doc: { $first: "$$ROOT" } } },
        { $replaceWith: "$doc" },
        latestPipeline[3],
      ])
      .toArray();
    const recs = await recordingSummaries(docs.filter((d) => d.recording?.chunks && !d.recording.deletedAt).map((d) => String(d._id)));
    for (const d of docs) out.set(d.applicationId, summaryOf(d, recs.get(String(d._id))));
  } catch {
    // The lists still show without the AI columns.
  }
  return out;
}

type BookingRow = { _id?: unknown; applicationId: string; status: "invited" | "booked" | "cancelled" | "expired"; open: boolean; start?: Date; expiresAt?: Date; interviewerName?: string; syncError?: string };

/** application id → its latest Round 2 booking (open first). Never throws. */
async function latestBookings(appIds: string[]): Promise<Map<string, BookingRow>> {
  const out = new Map<string, BookingRow>();
  if (!appIds.length) return out;
  try {
    const rows = await getDb()
      .collection(BOOKINGS)
      .find({ applicationId: { $in: appIds } }, { projection: { applicationId: 1, status: 1, open: 1, start: 1, expiresAt: 1, interviewerName: 1, syncError: 1, updatedAt: 1 } })
      .sort({ open: -1, updatedAt: -1 })
      .toArray();
    for (const r of rows as unknown as BookingRow[]) if (!out.has(r.applicationId)) out.set(r.applicationId, r);
  } catch {
    // no stage detail for Round 2
  }
  return out;
}

export type Stage = { label: string; state: StepState };

/** For a page of the list: the AI summary and the hiring stage of each application. */
export async function aiAndStages(apps: Application[]): Promise<Map<string, { ai: AiSummary | null; stage: Stage }>> {
  const ids = apps.map((a) => a.id);
  const [ai, books] = await Promise.all([aiSummaries(ids), latestBookings(ids)]);
  const out = new Map<string, { ai: AiSummary | null; stage: Stage }>();
  for (const a of apps) {
    const s = ai.get(a.id) ?? null;
    out.set(a.id, { ai: s, stage: stageOf(journeyFrom(a, s, books.get(a.id))) });
  }
  return out;
}

/** The five journey steps of one application from its AI summary and Round 2 booking. */
function journeyFrom(a: Application, s: AiSummary | null, b: BookingRow | undefined) {
  const iv = currentInterview(a);
  return journeyOf(a, {
    ai: s
      ? { id: s.id, status: s.status, score: s.score, passing: s.passing, startsAt: s.startsAt, result: s.result, scoring: s.scoring, needsReview: s.needsReview, decision: s.decision }
      : null,
    booking: b
      ? {
          id: b._id ? String(b._id) : undefined, status: b.status, open: b.open, start: b.start ? new Date(b.start).toISOString() : null,
          expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null, interviewerName: b.interviewerName, syncError: b.syncError,
        }
      : null,
    interview: iv ? { start: iv.start, cancelled: iv.cancelled } : null,
  });
}

/**
 * The hiring journey of one application (the application page), worked out exactly as the
 * lists' "Stage" column. `withAi` false (no access to AI interviews): the AI step shows as not sent.
 */
export async function applicationJourney(a: Application, withAi: boolean) {
  const [ai, books] = await Promise.all([withAi ? aiSummaries([a.id]) : Promise.resolve(new Map<string, AiSummary>()), latestBookings([a.id])]);
  return journeyFrom(a, ai.get(a.id) ?? null, books.get(a.id));
}
