// The latest AI interview of an application in the applicant lists (All applicants, Today's
// applications, Application status) and the applications export, as GrowthValley's
// lib/applicationAi.jsx + services/applicationAiSummary.js. Pure (labels, address
// parameters, texts), so pages, the export and the unit tests share it; the database side is
// applications-ai.ts.

export const AI_RESULT_FILTERS = ["pass", "fail", "insufficient", "unscored", "none"] as const;
export type AiResultFilter = (typeof AI_RESULT_FILTERS)[number];
export const AI_RECORDING_FILTERS = ["has", "none"] as const;
export type AiRecordingFilter = (typeof AI_RECORDING_FILTERS)[number];
export const APPLICATION_SORTS = ["newest", "ai_score"] as const;

export const AI_RESULT_FILTER_LABELS: Record<AiResultFilter, string> = {
  pass: "Above passing",
  fail: "Below passing",
  insufficient: "Too few answers",
  unscored: "AI interview, not scored",
  none: "No AI interview",
};
export const AI_RECORDING_FILTER_LABELS: Record<AiRecordingFilter, string> = { has: "Has a recording", none: "No recording" };
export const APPLICATION_SORT_LABELS: Record<(typeof APPLICATION_SORTS)[number], string> = { newest: "Newest first", ai_score: "Highest AI score" };

/** The AI filters and the sort of a list or export (address parameters aiMin, aiResult, aiRecording, sort). */
export type AiListFilters = { aiMin?: string; aiResult?: AiResultFilter | ""; aiRecording?: AiRecordingFilter | ""; sort?: "ai_score" | "" };

const isOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** Only known values from the address (an unknown ?sort= must not break the list). */
export function readAiFilters(sp: Record<string, string | undefined>): AiListFilters {
  const min = String(sp.aiMin ?? "").trim();
  const n = /^\d{1,3}$/.test(min) ? Math.min(100, Number(min)) : 0;
  return {
    aiMin: n > 0 ? String(n) : "",
    aiResult: isOf(AI_RESULT_FILTERS, sp.aiResult) ? sp.aiResult : "",
    aiRecording: isOf(AI_RECORDING_FILTERS, sp.aiRecording) ? sp.aiRecording : "",
    sort: sp.sort === "ai_score" ? "ai_score" : "",
  };
}

/** "AI score from" as typed: a whole number 0–100, or "" for any (as GrowthValley's aiMinValue). */
export function aiMinValue(v: string): string {
  const t = String(v ?? "").trim();
  if (t === "") return "";
  return String(Math.min(100, Math.max(0, Math.round(Number(t)) || 0)));
}

export const hasAiFilters = (a?: AiListFilters) => !!a && !!(a.aiMin || a.aiResult || a.aiRecording);

/** The AI filters as address parameters (empty ones left out). */
export function aiParams(a?: AiListFilters): Record<string, string> {
  const out: Record<string, string> = {};
  if (!a) return out;
  for (const k of ["aiMin", "aiResult", "aiRecording", "sort"] as const) if (a[k]) out[k] = a[k]!;
  return out;
}

/** The AI filters in words (Export dialog and the file's heading). */
export function describeAiFilters(a: AiListFilters): string[] {
  return [
    a.aiMin ? `AI score: at least ${a.aiMin}` : "",
    a.aiResult ? `AI result: ${AI_RESULT_FILTER_LABELS[a.aiResult]}` : "",
    a.aiRecording ? `Recording: ${AI_RECORDING_FILTER_LABELS[a.aiRecording]}` : "",
    a.sort === "ai_score" ? "Sorted by highest AI score" : "",
  ].filter(Boolean);
}

/** The latest AI interview of one application (null: never had one). */
export type AiSummary = {
  id: string;
  status: string;
  /** pending | running | ready | failed | null (not evaluated) */
  scoring: "pending" | "running" | "ready" | "failed" | null;
  score: number | null;
  passing: number | null;
  result: "pass" | "fail" | "insufficient" | null;
  recommendation: string | null;
  /** HR's latest decision on the interview */
  decision: string | null;
  needsReview: boolean;
  startsAt: Date | null;
  /** the playable recording (segments = parts), or null */
  recording: { parts: number; segments: number[]; durationMs: number; bytes: number } | null;
};

const AI_STATUS_LABELS: Record<string, string> = {
  unscheduled: "Not scheduled",
  scheduled: "Invited",
  accommodation: "Accommodation requested",
  in_progress: "In progress",
  interrupted: "Interrupted",
  completed: "Completed",
  missed: "Missed",
  expired: "Expired",
  cancelled: "Cancelled",
};
export const AI_DECISION_LABELS: Record<string, string> = {
  shortlist: "Shortlisted",
  reject: "Not selected",
  next_round: "Next round",
  move_stage: "Moved stage",
  reassess: "Another assessment",
  comment: "Comment",
};
export const AI_RECOMMENDATION_LABELS: Record<string, string> = {
  strongly_recommended: "Strongly recommended",
  recommended: "Recommended",
  hold: "Hold for HR review",
  not_recommended: "Not recommended",
};

export const mmss = (ms: number) => {
  const s = Math.round((Number(ms) || 0) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** "Above passing · HR: Next round · Needs review", "Scoring", "Not scored (Invited)", "No AI interview". */
export function aiResultText(ai: AiSummary | null): string {
  if (!ai) return "No AI interview";
  const parts = [
    ai.result
      ? AI_RESULT_FILTER_LABELS[ai.result]
      : ai.scoring === "pending" || ai.scoring === "running"
        ? "Scoring"
        : `Not scored (${AI_STATUS_LABELS[ai.status] ?? ai.status})`,
  ];
  if (ai.decision) parts.push(`HR: ${AI_DECISION_LABELS[ai.decision] ?? ai.decision}`);
  if (ai.needsReview) parts.push("Needs review");
  return parts.join(" · ");
}

/** "Yes, 12:34 (2 parts)", "No recording", or "" without an AI interview. */
export function recordingText(ai: AiSummary | null): string {
  if (!ai) return "";
  const rec = ai.recording;
  if (!rec?.parts) return "No recording";
  return `Yes${rec.durationMs ? `, ${mmss(rec.durationMs)}` : ""}${rec.parts > 1 ? ` (${rec.parts} parts)` : ""}`;
}

/** The grid card badge text: "AI 72/100", "AI: scoring…", "AI interview sent", "AI: not scored". */
export function aiBadgeText(ai: AiSummary): string {
  if (typeof ai.score === "number") return `AI ${ai.score}/100`;
  if (ai.result === "insufficient") return "AI: too few answers";
  if (ai.scoring === "pending" || ai.scoring === "running") return "AI: scoring…";
  if (["unscheduled", "scheduled", "accommodation", "in_progress", "interrupted"].includes(ai.status)) return "AI interview sent";
  return "AI: not scored";
}

/** Hover text: the recommendation, HR's decision, "Needs review". */
export function aiTitle(ai: AiSummary): string {
  return [
    ai.recommendation && AI_RECOMMENDATION_LABELS[ai.recommendation],
    ai.decision && `HR decision: ${AI_DECISION_LABELS[ai.decision] ?? ai.decision}`,
    ai.needsReview && "Needs review",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const aiStatusLabel = (s: string) => AI_STATUS_LABELS[s] ?? s;
