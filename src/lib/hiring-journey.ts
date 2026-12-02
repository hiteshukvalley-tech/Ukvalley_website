import { applicationStatusLabel, type ApplicationStatus } from "./applications-validation.ts";

// The hiring journey of an application (as GrowthValley's services/hiringJourney.js):
// one line HR can read at a glance on the application page, gathering what the
// other pages know:  Applied → AI interview → Shortlisted → Round 2 → Result.
// Worked out on request; nothing is stored. Pure (unit-tested).

export type StepState = "done" | "current" | "waiting" | "problem" | "skipped" | "todo";
export type JourneyStep = {
  key: "applied" | "ai" | "shortlist" | "round2" | "result";
  label: string;
  state: StepState;
  text: string;
  /** the AI interview step: its id (the step links to it), score, result and review flag */
  interviewId?: string;
  score?: number;
  result?: "pass" | "fail" | "insufficient" | null;
  needsReview?: boolean;
  /** the Round 2 step: its booking (the step links to the booking card) */
  bookingId?: string;
};

/**
 * The AI interview as the journey needs it (latest one), or null. `result`, `scoring`,
 * `needsReview` and `decision` come from the list summary (applications-ai.ts); without
 * `result` the score is compared with `passing`.
 */
export type JourneyAi = {
  id?: string;
  status: string;
  score?: number | null;
  passing?: number | null;
  startsAt?: Date | null;
  result?: "pass" | "fail" | "insufficient" | null;
  scoring?: string | null;
  needsReview?: boolean;
  /** HR's latest decision on the interview (next_round counts as shortlisted, as GrowthValley) */
  decision?: string | null;
} | null;
/** The Round 2 booking (latest), or null. */
export type JourneyBooking = { id?: string; status: "invited" | "booked" | "cancelled" | "expired"; open: boolean; start?: string | null; expiresAt?: string | null; interviewerName?: string; syncError?: string } | null;
/** The interview HR set by hand, or null. */
export type JourneyInterview = { start: Date | null; cancelled: boolean } | null;

const SHORTLISTED: ApplicationStatus[] = ["shortlisted", "interview-scheduled", "rescheduled", "next-round", "selected", "offer-issued", "offer-accepted", "offer-declined", "hired", "not-joined"];
const FINAL: Partial<Record<ApplicationStatus, StepState>> = {
  selected: "done", "offer-issued": "done", "offer-accepted": "done", hired: "done",
  rejected: "problem", "offer-declined": "problem", "not-joined": "problem", "no-show": "problem", "on-hold": "waiting",
};

const fmt = (d: Date | string) =>
  new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
const fmtDay = (d: Date | string) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });

const RESULT_WORDS = { pass: "above passing", fail: "below passing", insufficient: "too few answers" } as const;
const AI_STAGE = { pass: "AI interview passed", fail: "AI interview below passing", insufficient: "AI interview: too few answers" } as const;

function aiStep(ai: JourneyAi): JourneyStep {
  if (!ai) return { key: "ai", label: "AI interview", state: "todo", text: "Not sent" };
  const step = { key: "ai" as const, label: "AI interview", ...(ai.id ? { interviewId: ai.id } : {}) };
  const score = typeof ai.score === "number" ? ai.score : null;
  // An interview that expired after it was scored still shows its score (as GrowthValley).
  if (ai.status === "completed" || (ai.status === "expired" && score !== null)) {
    if (score === null) return { ...step, state: "current", text: ai.scoring === "failed" ? "Completed · scoring failed" : "Completed · scoring…" };
    const result = ai.result ?? (typeof ai.passing === "number" ? (score >= ai.passing ? "pass" : "fail") : "pass");
    const review = ai.needsReview ? " · needs review" : "";
    return { ...step, state: result === "pass" ? "done" : "problem", text: `Score ${score}/100 · ${RESULT_WORDS[result]}${review}`, score, result, needsReview: !!ai.needsReview };
  }
  if (ai.status === "in_progress" || ai.status === "interrupted") return { ...step, state: "current", text: "Taking it now / started" };
  if (ai.status === "scheduled" || ai.status === "accommodation") return { ...step, state: "waiting", text: ai.startsAt ? `Invited · ${fmt(ai.startsAt)}` : "Invited" };
  if (ai.status === "unscheduled") return { ...step, state: "waiting", text: "Not scheduled yet" };
  if (ai.status === "missed" || ai.status === "expired") return { ...step, state: "problem", text: "Not taken in time" };
  if (ai.status === "withdrawn") return { ...step, state: "problem", text: "Candidate withdrew" };
  return { ...step, state: "skipped", text: "Cancelled" };
}

function round2Step(b: JourneyBooking, iv: JourneyInterview, status: ApplicationStatus, now: number): JourneyStep {
  if (!b) {
    const step = { key: "round2" as const, label: "Round 2" };
    // A Round 2 time HR set by hand (no self-booking).
    if (iv?.start && !iv.cancelled) return { ...step, state: iv.start.getTime() < now ? "done" : "current", text: `Interview ${fmt(iv.start)} (set by HR)` };
    return { ...step, state: "todo", text: SHORTLISTED.includes(status) ? "Link not sent yet" : "—" };
  }
  const step = { key: "round2" as const, label: "Round 2", ...(b.id ? { bookingId: b.id } : {}) };
  if (b.syncError) return { ...step, state: "problem", text: b.syncError.slice(0, 120) };
  if (b.status === "booked" && b.open && b.start) {
    return { ...step, state: new Date(b.start).getTime() < now ? "done" : "current", text: `Booked ${fmt(b.start)}${b.interviewerName ? ` with ${b.interviewerName}` : ""}` };
  }
  if (b.status === "invited" && b.open) {
    if (b.expiresAt && new Date(b.expiresAt).getTime() < now) return { ...step, state: "problem", text: "Booking link expired, not booked" };
    return { ...step, state: "waiting", text: `Link sent · not booked yet${b.expiresAt ? ` (until ${fmtDay(b.expiresAt)})` : ""}` };
  }
  return { ...step, state: "skipped", text: b.status === "expired" ? "Booking link expired" : "Booking cancelled" };
}

/** The five steps for one application. */
export function journeyOf(app: { status: ApplicationStatus; createdAt: Date }, data: { ai: JourneyAi; booking: JourneyBooking; interview: JourneyInterview }, now = Date.now()): JourneyStep[] {
  // HR's "Next round" on the AI interview also counts as shortlisted (as GrowthValley).
  const nextRound = data.ai?.decision === "next_round";
  const shortlisted = SHORTLISTED.includes(app.status) || nextRound;
  const final = FINAL[app.status];
  return [
    { key: "applied", label: "Applied", state: "done", text: fmtDay(app.createdAt) },
    aiStep(data.ai),
    {
      key: "shortlist",
      label: "Shortlisted",
      state: shortlisted ? "done" : app.status === "rejected" ? "problem" : app.status === "on-hold" ? "waiting" : "todo",
      text: shortlisted ? (nextRound ? "Next round" : "Yes") : app.status === "rejected" ? "Not selected" : app.status === "on-hold" ? "On hold" : "Not yet",
    },
    round2Step(data.booking, data.interview, app.status, now),
    { key: "result", label: "Result", state: final ?? "todo", text: final ? applicationStatusLabel[app.status] : "Open" },
  ];
}

/** The current stage in a few words. */
export function stageOf(steps: JourneyStep[]): { label: string; state: StepState } {
  const result = steps.find((s) => s.key === "result")!;
  if (result.state !== "todo") return { label: result.text, state: result.state };
  for (const key of ["round2", "shortlist", "ai"] as const) {
    const s = steps.find((x) => x.key === key)!;
    // A scored AI interview: the result in words (the lists already show the score itself).
    if (key === "ai" && typeof s.score === "number") return { label: `${s.result ? AI_STAGE[s.result] : "AI interview scored"}${s.needsReview ? " · needs review" : ""}`, state: s.state };
    if (s.state === "problem") return { label: `${s.label}: ${s.text}`, state: "problem" };
    if (s.state !== "todo" && s.state !== "skipped") return { label: `${s.label}: ${s.text}`, state: s.state };
  }
  return { label: "Applied", state: "done" };
}
