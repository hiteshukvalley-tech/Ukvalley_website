// "Share with a hiring manager" (GrowthValley v3), the pure parts: a link's
// status, which interviews can be shared, and the read-only report a shared
// link shows. The report has the candidate's name, the role, the AI score and
// report, the transcript, the test result and a summary of the warnings,
// never the email, phone, resume, HR notes or the HR decision.

import { cheatFlagLabel, criteriaRowsOf, recommendationLabel, sectionNameOf, type ExperienceType } from "./types.ts";
import type { InterviewRecord, ShareRecord } from "./store";

export const SHARE_HOURS = [
  [24, "24 hours"],
  [72, "3 days"],
  [168, "7 days"],
  [720, "30 days"],
] as const;
export const SHARE_MIN_HOURS = 24;
export const SHARE_MAX_HOURS = 720;
export const MAX_SHARES = 20;
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;
export const SHARE_NOT_VALID = "This report link is not valid or has expired.";

export type ShareStatus = "ok" | "revoked" | "expired" | "missing";

/** The status of a stored link at `now`. */
export function shareStatus(share: Pick<ShareRecord, "revokedAt" | "expiresAt"> | null | undefined, now = Date.now()): ShareStatus {
  if (!share) return "missing";
  if (share.revokedAt) return "revoked";
  if (!share.expiresAt || new Date(share.expiresAt).getTime() <= new Date(now).getTime()) return "expired";
  return "ok";
}

/** Interviews that can be shared: taken (completed, or ended with answers). */
export const isShareable = (i: Pick<InterviewRecord, "status" | "answers">) =>
  i.status === "completed" || (i.status === "expired" && i.answers.length > 0);

/** A link as HR sees it in the list (never the secret or its hash). */
export type ShareRow = Omit<ShareRecord, "tokenHash"> & { status: ShareStatus; active: boolean };
export function shareRow(share: ShareRecord, now = Date.now()): ShareRow {
  const s: Partial<ShareRecord> = { ...share };
  delete s.tokenHash;
  return { ...(s as Omit<ShareRecord, "tokenHash">), status: shareStatus(share, now), active: shareStatus(share, now) === "ok" };
}

export type SharedReport = {
  candidateName: string;
  position: string;
  experienceType: ExperienceType;
  completedAt: string | null;
  expiresAt: string;
  evaluation: {
    overall: number;
    passingScore: number;
    recommendation: string;
    /** pass / fail by the passing score, or too few answers to score (older results: from the score) */
    result: "pass" | "fail" | "insufficient";
    summary: string;
    /** score 0–10 (null when the interview did not assess it), as GrowthValley shows it */
    criteria: { label: string; weight: number; score: number | null; assessed: boolean; evidence: string }[];
    /** score 0–10, percent 0–100, questions scored in the section */
    sections: { label: string; score: number; percent: number; questions: number }[];
    strengths: string[];
    concerns: string[];
    skillGaps: string[];
    training: string[];
  } | null;
  transcript: { number: number; followUp: boolean; section: string; question: string; answer: string; skipped: boolean; score?: number; comment?: string }[];
  test: { correct: number; total: number; auto: boolean } | null;
  /** the interview had a test (taken or not) */
  hadTest: boolean;
  flags: { count: number; labels: string[]; kinds: { label: string; count: number }[] };
  recordings: { segment: number }[];
  /** answers given (not skipped): with none, "Not enough answers to score" */
  answered: number;
  /** times this link was opened (this view included) */
  views: number;
};

/** The read-only report for a shared link (pure). `segments`: the playable recording parts, when the link includes them. */
export function sharedReport(
  i: Pick<InterviewRecord, "candidate" | "position" | "experienceType" | "completedAt" | "questions" | "answers" | "mcq" | "flags" | "evaluation" | "config">,
  share: Pick<ShareRecord, "expiresAt" | "includeRecording"> & { views?: number },
  segments: number[] = []
): SharedReport {
  const r = i.evaluation.result;
  const answerOf = new Map(i.answers.map((a) => [a.questionId, a]));
  const scoreOf = new Map((r?.questions ?? []).map((q) => [q.questionId, q]));
  let n = 0;
  const transcript = i.questions.map((q) => {
    if (!q.followUpOf) n++;
    const a = answerOf.get(q.id);
    const s = scoreOf.get(q.id);
    const answered = !!a && !a.skipped && !!a.text.trim();
    return {
      number: n,
      followUp: Boolean(q.followUpOf),
      section: sectionNameOf(q.section, i.config),
      question: q.text,
      answer: answered ? a!.text : "",
      skipped: !!a && !answered,
      ...(s ? { score: s.score, comment: s.comment } : {}),
    };
  });
  const mcq = i.mcq;
  const kinds = [...new Set(i.flags.map((f) => f.kind))];
  const counts = new Map<string, number>();
  for (const f of i.flags) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  return {
    candidateName: i.candidate.name || "Candidate",
    position: i.position,
    experienceType: i.experienceType,
    completedAt: i.completedAt ? new Date(i.completedAt).toISOString() : null,
    expiresAt: new Date(share.expiresAt).toISOString(),
    evaluation: r
      ? {
          overall: r.overall,
          passingScore: r.passingScore,
          recommendation: recommendationLabel[r.recommendation] ?? r.recommendation,
          result: r.result ?? (i.answers.every((a) => a.skipped || !a.text.trim()) ? "insufficient" : r.overall >= r.passingScore ? "pass" : "fail"),
          summary: r.summary,
          criteria: criteriaRowsOf(i.config).map(({ key: k, label, weight }) => {
            const c = r.criteria[k];
            const assessed = c?.assessed !== false && typeof c?.score === "number";
            // Stored 0–100 (the AI's 0–10 × 10); shown out of 10.
            return { label, weight, score: assessed ? Math.round(c.score) / 10 : null, assessed, evidence: c?.evidence ?? "" };
          }),
          sections: Object.keys(r.sections).filter((s) => typeof r.sections[s] === "number").map((s) => ({
            label: sectionNameOf(s, i.config),
            score: Math.round(r.sections[s]!) / 10,
            percent: Math.max(0, Math.min(100, r.sections[s]!)),
            questions: r.questions.filter((x) => i.questions.find((q) => q.id === x.questionId && !q.followUpOf)?.section === s).length,
          })),
          strengths: r.strengths,
          concerns: r.weaknesses,
          skillGaps: r.skillGaps,
          training: r.training,
        }
      : null,
    transcript,
    test: mcq?.submittedAt ? { correct: mcq.questions.filter((q) => mcq.answers?.[q.id] === q.correctIndex).length, total: mcq.questions.length, auto: !!mcq.autoSubmitted } : null,
    hadTest: Boolean(mcq?.questions.length),
    flags: { count: i.flags.length, labels: kinds.map((k) => cheatFlagLabel[k] ?? k), kinds: kinds.map((k) => ({ label: cheatFlagLabel[k] ?? k, count: counts.get(k) ?? 0 })) },
    recordings: share.includeRecording ? segments.map((segment) => ({ segment })) : [],
    answered: i.answers.filter((a) => !a.skipped && a.text.trim()).length,
    views: share.views ?? 0,
  };
}
