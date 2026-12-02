// Interview-room rules shared by the server and the unit tests (GrowthValley's
// aiInterviewEngine.js): follow-up questions and the hard time limit. Pure.

import { INTERRUPTION_MS, startsRemaining } from "./starts.ts";
import { timeLimitEndsAt, toZoneWall, type AiInterviewSettings } from "./types.ts";

/** At most one follow-up per main question. */
export const MAX_FOLLOWUPS_PER_QUESTION = 1;
/** A follow-up being written: a reload waits for it this long before moving on without it. */
export const FOLLOWUP_WAIT_MS = 30_000;
/** Test answers are accepted this long after the end; then the server closes the test itself. */
export const MCQ_GRACE_MS = 60_000;
/** The page's own "time is up" submit counts as time-up only this close to the server's end time. */
export const MCQ_AUTO_SLACK_MS = 5_000;

/** Follow-ups allowed in one interview: half the main questions (rounded up), and never more than HR's own limit. */
export function followUpBudget(mainQuestions: number, maxFollowUps?: number | null): number {
  const half = Math.ceil(Math.max(0, mainQuestions) / 2);
  return typeof maxFollowUps === "number" && Number.isFinite(maxFollowUps) ? Math.max(0, Math.min(half, Math.floor(maxFollowUps))) : half;
}

/**
 * Whether the AI may ask a follow-up after this answer (decided before saving
 * it): not skipped, a main question, within 85% of the interview's length,
 * within the budget, none for this question yet, and at least 3 characters.
 */
export function mayFollowUp(o: {
  skipped: boolean;
  isFollowUp: boolean;
  answer: string;
  startedAt: Date | null | undefined;
  now: Date;
  durationMinutes: number;
  mainQuestions: number;
  followUpsSoFar: number;
  followUpsHere: number;
  maxFollowUps?: number | null;
}): boolean {
  if (o.skipped || o.isFollowUp) return false;
  if (o.answer.trim().length < 3) return false;
  const elapsed = o.startedAt ? o.now.getTime() - new Date(o.startedAt).getTime() : 0;
  if (elapsed >= (o.durationMinutes || 25) * 60_000 * 0.85) return false;
  if (o.followUpsHere >= MAX_FOLLOWUPS_PER_QUESTION) return false;
  return o.followUpsSoFar < followUpBudget(o.mainQuestions, o.maxFollowUps);
}

/** When the AI is still deciding on a follow-up (marked less than FOLLOWUP_WAIT_MS ago): the room must wait. */
export const followUpPending = (pendingAt: Date | null | undefined, now = Date.now()) =>
  !!pendingAt && now - new Date(pendingAt).getTime() < FOLLOWUP_WAIT_MS;

/**
 * When the interview ends with the hard time limit: counted from the first
 * question asked (or the test start), not from Start, so time spent waiting
 * for the questions to be prepared does not use up the interview. Null without
 * a hard limit or before anything was asked.
 */
export function interviewEndsAt(
  config: Pick<AiInterviewSettings, "hardTimeLimit" | "graceMinutes" | "durationMinutes">,
  i: { questions: { askedAt?: Date | null }[]; mcq?: { startedAt?: Date | null } | null }
): Date | null {
  const asked = i.questions.map((q) => (q.askedAt ? new Date(q.askedAt).getTime() : NaN)).filter(Number.isFinite);
  if (i.mcq?.startedAt) asked.push(new Date(i.mcq.startedAt).getTime());
  if (!asked.length) return null;
  return timeLimitEndsAt(config, new Date(Math.min(...asked)));
}

/** Whether a test submitted with the page's `auto` flag really ran out of time (decided by the server clock). */
export function testTimedOut(deadline: Date | null | undefined, auto: boolean | "system", now = Date.now()): boolean {
  if (!deadline) return false;
  const end = new Date(deadline).getTime();
  if (now > end + MCQ_GRACE_MS || auto === "system") return true;
  return !!auto && now >= end - MCQ_AUTO_SLACK_MS;
}

/**
 * The text the AI voice says for question `index` of the list asked so far:
 * the greeting before the first question, "Next question." before later main
 * questions, nothing extra before a follow-up.
 */
export function spokenTurnText(greeting: string | null | undefined, index: number, mainNumber: number, followUp: boolean, question: string): string {
  const intro = index === 0 && greeting ? `${greeting} ` : "";
  return `${intro}${followUp ? "" : mainNumber > 1 ? "Next question. " : ""}${question}`;
}

// --- welcome / ready screens (GrowthValley's publicView) -------------------------------------------

// "Starts allowed" (GrowthValley's maxAttempts) lives in starts.ts; the room uses the same helpers.
export { INTERRUPTION_MS, outOfStarts, startsAllowedOf, startsUsedOf } from "./starts.ts";

/**
 * Starts still allowed (GrowthValley's attemptsLeft): "Starts allowed" minus the starts used.
 * 1 before the start means "You can start this interview once".
 */
export const startsLeftOf = startsRemaining;

/** GrowthValley's refusal when every start is used (HTTP 429; the page shows "Interview paused"). */
export const NO_STARTS_LEFT_TEXT =
  "You have used every start allowed for this interview. Our HR team has been told; please reply to the invitation email if you would like to continue.";

/**
 * Whether continuing a started interview now uses one of the starts allowed (GrowthValley's
 * startSession / checkResume): after a break of more than 15 minutes since the last activity,
 * also when nothing new was answered. A running interview (a room request) or an interrupted
 * one (Start / Continue) can count; the first start never does here.
 */
export function resumeCounts(i: { status: string; lastActivityAt?: Date | null; startedAt?: Date | null }, now = Date.now()): boolean {
  if (i.status !== "interrupted" && i.status !== "in_progress") return false;
  const last = i.lastActivityAt ?? i.startedAt;
  return !last || now - new Date(last).getTime() > INTERRUPTION_MS;
}

/** The multiple-choice test the welcome screen announces: the prepared one, else the settings' (null when there is none). */
export function welcomeMcq(i: {
  mcq?: { questions: unknown[] } | null;
  config: { mcqEnabled: boolean; mcqCount: number; mcqMinutes: number };
}): { count: number; minutes: number } | null {
  if (i.mcq) return i.mcq.questions.length ? { count: i.mcq.questions.length, minutes: i.config.mcqMinutes } : null;
  return i.config.mcqEnabled && i.config.mcqCount > 0 ? { count: i.config.mcqCount, minutes: i.config.mcqMinutes } : null;
}

// --- "I need more time" (GrowthValley's extendSelf) -------------------------------------------------

/** Days a candidate may add when the interview's settings don't say (interviews from before the setting). */
export const SELF_EXTEND_DEFAULT_DAYS = 2;
const DAY_MS = 86400_000;

/**
 * Whether the interview was sent with a deadline ("Days to complete": Start right away, Send now,
 * or HR's "Change the deadline"): its link closes at 11:59 pm in the company time zone (the
 * interview's settings; India time by default). A booked slot instead closes `joinWindowHours` after its start.
 */
export function sentWithDeadline(schedule: { closesAt: Date } | null | undefined, timeZone?: string): boolean {
  if (!schedule) return false;
  const wall = toZoneWall(new Date(schedule.closesAt), timeZone || "Asia/Kolkata");
  return wall.getUTCHours() === 23 && wall.getUTCMinutes() === 59;
}

/** The days this interview allows (its frozen settings; 0–14). */
export function selfExtendDaysOf(config: { selfExtendDays?: number } | null | undefined): number {
  const d = config?.selfExtendDays;
  return Number.isInteger(d) ? Math.max(0, Math.min(14, d as number)) : SELF_EXTEND_DEFAULT_DAYS;
}

/** The open statuses (GrowthValley's OPEN_STATUSES invited / in_progress): the deadline can still be moved. */
export const OPEN_FOR_EXTEND = ["scheduled", "in_progress", "interrupted", "accommodation"];

/** GrowthValley's CLOSED_TEXT: why a closed interview can't be used (by its status). */
export function closedText(i: { status: string; withdrawnAt?: Date | null }): string {
  if (i.withdrawnAt) return "You withdrew your consent for this interview, so it is closed. Reply to the invitation email if you change your mind.";
  switch (i.status) {
    case "completed":
      return "You have already completed this interview. Thank you! Our HR team will be in touch.";
    case "cancelled":
      return "This interview has been cancelled. Our HR team will contact you about the next steps.";
    case "expired":
    case "missed":
    case "unscheduled":
      return "The time to take this interview has ended. If you still wish to be considered, please reply to the invitation email.";
    default:
      return "This interview is closed.";
  }
}

export type SelfExtendInfo = { canExtend: boolean; days: number; extendedAt: string | null; newDeadline: string | null };

/**
 * { canExtend, days, extendedAt } for the portal (GrowthValley's extendInfo): allowed once, before
 * the deadline, while the interview is open (also while it is running), whatever way the deadline
 * was set ("Days to complete" or a booked slot).
 */
export function selfExtendInfo(
  i: { status: string; schedule: { startsAt: Date; closesAt: Date } | null; selfExtendedAt?: Date | null; withdrawnAt?: Date | null; config: { selfExtendDays?: number; timeZone?: string } },
  now = Date.now()
): SelfExtendInfo {
  const days = selfExtendDaysOf(i.config);
  const extendedAt = i.selfExtendedAt ? new Date(i.selfExtendedAt).toISOString() : null;
  const closesAt = i.schedule ? new Date(i.schedule.closesAt).getTime() : NaN;
  const canExtend = days > 0 && !extendedAt && !i.withdrawnAt && OPEN_FOR_EXTEND.includes(i.status) && closesAt > now;
  return { canExtend, days, extendedAt, newDeadline: canExtend ? new Date(closesAt + days * DAY_MS).toISOString() : null };
}

/** Why "I need more time" was refused (GrowthValley's texts, in its order). */
export function selfExtendRefusal(i: Parameters<typeof selfExtendInfo>[0], now = Date.now()): string {
  if (i.selfExtendedAt) return "You have already used your one extension for this interview.";
  if (selfExtendDaysOf(i.config) <= 0) return "Extensions are not available for this interview. Please reply to the invitation email if you need more time.";
  if (i.withdrawnAt || !OPEN_FOR_EXTEND.includes(i.status)) return closedText(i);
  if (!i.schedule || new Date(i.schedule.closesAt).getTime() <= now) return "The deadline has already passed, so it can no longer be extended.";
  return "Extending the deadline is not available right now. Please reply to your invitation email if you need more time.";
}
