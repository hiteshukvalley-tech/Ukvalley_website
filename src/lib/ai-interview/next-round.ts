import "server-only";
import { setDecision, type DecisionResult } from "./lifecycle";
import { adminInterviewUrl } from "./notify";
import { getInterview, type InterviewRecord } from "./store";
import { recommendationLabel } from "./types";

// "Next round" in one click (GrowthValley's aiInterviewInbox.js nextRound): the decision, then
// the application's interview form opens filled in from the AI report (?aiPrefill=<interview id>).
// Server-only.

/** What the application's form is filled in with: the round, the agenda (topics), notes for the interviewers. */
export type NextRoundPrefill = { interviewId: string; status: "next-round"; round: string; agenda: string; notes: string; topics: string[] };

export function nextRoundPrefill(i: InterviewRecord): NextRoundPrefill {
  const r = i.evaluation.result;
  const topics = (r?.nextRoundTopics ?? []).slice(0, 6);
  const note = i.hr.current?.decision === "next_round" ? i.hr.current.note : "";
  const notes = [
    `AI interview (round 1)${r ? `: score ${r.overall}/100, ${recommendationLabel[i.hr.recommendationOverride ?? r.recommendation]}` : ""}.`,
    r?.weaknesses?.length ? `Concerns: ${r.weaknesses.join(" ")}` : "",
    r?.skillGaps?.length ? `Skill gaps: ${r.skillGaps.join(", ")}.` : "",
    note ? `HR note: ${note}` : "",
    `Report: ${adminInterviewUrl(i.id)}`,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 2000);
  return {
    interviewId: i.id,
    status: "next-round",
    round: "Round 2",
    agenda: topics.length ? `Topics to explore: ${topics.join(" ")}`.slice(0, 500) : "",
    notes,
    topics,
  };
}

/** The prefill for an application page (?aiPrefill=<id>), only when that interview belongs to the application. */
export async function prefillFor(applicationId: string, interviewId: string | undefined | null): Promise<NextRoundPrefill | null> {
  const id = String(interviewId ?? "").trim();
  if (!id || id.length > 64) return null;
  const i = await getInterview(id).catch(() => null);
  if (!i || i.applicationId !== applicationId) return null;
  return nextRoundPrefill(i);
}

/**
 * Sets "Next round" and returns what the panel needs next. scheduleBy "hr": no booking link
 * (HR opens the application's interview form); "candidate": the Round 2 booking link (sent
 * automatically when that is on; otherwise the panel sends it).
 */
export async function nextRound(
  id: string,
  o: { note?: string; updateApplication?: boolean; notifyCandidate?: boolean; scheduleBy?: "hr" | "candidate"; confirmIntegrity?: boolean },
  by: string
): Promise<DecisionResult & { applicationId: string | null; prefill: NextRoundPrefill | null }> {
  const res = await setDecision(
    id,
    { decision: "next_round", note: o.note, updateApplication: o.updateApplication !== false, notifyCandidate: o.notifyCandidate, skipBookingLink: o.scheduleBy !== "candidate", confirmIntegrity: o.confirmIntegrity },
    by
  );
  const i = res.interview;
  return { ...res, applicationId: i && res.applicationStatus !== null ? i.applicationId : null, prefill: i ? nextRoundPrefill(i) : null };
}
