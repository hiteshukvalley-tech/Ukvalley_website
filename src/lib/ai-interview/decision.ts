// HR's decision on an AI interview (GrowthValley's hrDecision, services/aiInterviewReports.js):
// one current decision per interview (Next round / On hold / Not selected), and what "Also set
// the application status" may do. Pure and client-safe (the admin panel, the server and the
// unit tests use it).

import { applicationStatusLabel, isApplicationStatus, type ApplicationStatus } from "../applications-validation.ts";

export const AI_DECISIONS = ["next_round", "hold", "reject"] as const;
export type AiDecision = (typeof AI_DECISIONS)[number];
export const isAiDecision = (v: unknown): v is AiDecision => typeof v === "string" && (AI_DECISIONS as readonly string[]).includes(v);

export const aiDecisionLabel: Record<AiDecision, string> = { next_round: "Next round", hold: "On hold", reject: "Not selected" };

/** The application status each decision sets (as GrowthValley: Next round → Shortlisted). */
export const DECISION_APP_STATUS: Record<AiDecision, ApplicationStatus> = { next_round: "shortlisted", hold: "on-hold", reject: "rejected" };

/**
 * Application statuses a decision may move on from: the stages up to the AI interview. A later or
 * final stage (interview scheduled, selected, rejected, offer, joined…) is never moved back,
 * except a status this interview's own earlier decision set (HR changing their mind).
 */
export const DECISION_FROM_STATUSES: readonly ApplicationStatus[] = ["new", "reviewing", "shortlisted", "on-hold"];

/** HR's current decision on an interview (`hr.current`); null = not decided (the review inbox). */
export type HrCurrent = {
  decision: AiDecision;
  note: string;
  by: string;
  at: Date;
  notifyCandidate: boolean;
  /** the application status this decision set, and the one it was at before */
  appliedStatus?: string;
  appliedFrom?: string;
};

const label = (s: string) => (isApplicationStatus(s) ? applicationStatusLabel[s] : s);

/**
 * What "Also set the application status" does: { update: status | null, reason }.
 * `appStatus`: the application's status now (null: deleted); `applied`: the status this
 * interview's earlier decision set.
 */
export function applicationMove(o: { decision: AiDecision | null; appStatus: string | null | undefined; applied?: string | null }): { update: ApplicationStatus | null; reason: string | null } {
  const { decision, appStatus, applied } = o;
  if (appStatus === null || appStatus === undefined) return { update: null, reason: "The application no longer exists." };
  if (!decision) return { update: null, reason: `The decision was cleared; the application status was left as it is (${label(appStatus)}).` };
  const to = DECISION_APP_STATUS[decision];
  if (appStatus === to) return { update: null, reason: `The application is already ${label(appStatus)}.` };
  if ((DECISION_FROM_STATUSES as readonly string[]).includes(appStatus) || (applied && applied === appStatus)) return { update: to, reason: null };
  return { update: null, reason: `The application is at "${label(appStatus)}", a later or final stage, so its status was left as it is.` };
}

/** Decisions from before `hr.current` existed: the last of these in the log counts as current. */
const LEGACY: Record<string, AiDecision> = { shortlist: "next_round", next_round: "next_round", reject: "reject", hold: "hold" };
export const LEGACY_DECISION_KINDS = Object.keys(LEGACY);

/** The current decision of an older record, read from its decision log (null when none). */
export function legacyCurrent(decisions: readonly { kind: string; by: string; at: Date; note?: string; stage?: string }[] | null | undefined): HrCurrent | null {
  for (let n = (decisions?.length ?? 0) - 1; n >= 0; n--) {
    const d = decisions![n];
    const decision = LEGACY[d.kind];
    if (decision) return { decision, note: d.note ?? "", by: d.by, at: d.at, notifyCandidate: false, ...(d.stage ? { appliedStatus: d.stage } : {}) };
  }
  return null;
}

/**
 * Why no decision can be recorded on this interview yet (null: it can). Only after the
 * candidate took it: completed, expired part-way, or withdrawn after starting.
 */
export function decisionBlocked(i: { status: string; withdrawnAt?: Date | null; startedAt?: Date | null; completedAt?: Date | null; retakenBy?: string | null }): string | null {
  if (i.status === "cancelled" && i.withdrawnAt) {
    return i.startedAt || i.completedAt ? null : "The candidate withdrew their consent before starting the interview, so there is nothing to decide on here. Record the decision on the application instead.";
  }
  if (i.status === "cancelled") return "This interview was cancelled, so there is nothing to decide on here. Record the decision on the application instead.";
  if (i.status === "completed" || i.status === "expired") return null;
  return "Decide after the candidate has taken the interview.";
}
