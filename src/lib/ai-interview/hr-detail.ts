// Pure rules behind the HR interview page (GrowthValley's AiInterviewDetail.jsx and
// aiInterviewService.js), kept import-free so unit tests run them under node --test.

/** Statuses whose link still works (types.ts OPEN_STATUSES; repeated here to stay import-free). */
const OPEN = ["scheduled", "accommodation", "in_progress", "interrupted"];

/** GrowthValley's words when "Allow text-only interview" answers a request on a closed interview. */
export const ACCOMMODATION_CLOSED_TEXT = "This interview is closed, so the request can no longer be answered. Create a new AI interview if needed.";
/** GrowthValley's words for a closed link (anything else that needs it). */
export const LINK_CLOSED_TEXT = "This interview is closed, so its link no longer works.";

/**
 * Why a written (text-only) interview can't be allowed now, or null when it can: only while the
 * link is open (GrowthValley's decideAccommodation; a closed one would get an email with a dead link).
 */
export function writtenRefusal(
  i: { status: string; schedule: { closesAt: Date | string } | null; accommodation?: { requestedAt?: Date | string; resolvedAt?: Date | string } | null },
  now = Date.now()
): string | null {
  const open = OPEN.includes(i.status) && !!i.schedule && new Date(i.schedule.closesAt).getTime() > now;
  if (open) return null;
  return i.accommodation?.requestedAt && !i.accommodation.resolvedAt ? ACCOMMODATION_CLOSED_TEXT : LINK_CLOSED_TEXT;
}

// --- "Play from here" (GrowthValley's seekTo) ----------------------------------------------------

export type RecordingPart = { segment: number; startedAt: number };

/** The recorder hands over a piece every 5 seconds: the first piece arrives about that long after the part started. */
export const FIRST_PIECE_MS = 5000;

/**
 * When each recording part started (ms). An answer saved with its part and its offset into it gives
 * the exact start (submitted at `endedAt`, `offsetMs` into the part); otherwise the arrival of the
 * part's first piece, less one piece.
 */
export function partStarts(
  segments: { segment: number; from: Date | string }[],
  answers: { segment?: number; offsetMs?: number; endedAt: Date | string }[] = []
): RecordingPart[] {
  return segments
    .map((s) => {
      const a = answers.find((x) => (x.segment ?? 0) === s.segment && typeof x.offsetMs === "number");
      const startedAt = a ? new Date(a.endedAt).getTime() - (a.offsetMs as number) : new Date(s.from).getTime() - FIRST_PIECE_MS;
      return { segment: s.segment, startedAt };
    })
    .sort((x, y) => x.startedAt - y.startedAt);
}

/**
 * The part and the second to play for a moment of the interview (a question's asked time), and its
 * "mm:ss" label ("part 2 01:05" when there are several parts), or null when no part covers it.
 * GrowthValley: the part running at that moment; the first question is asked just before the
 * recording starts, so a moment up to 3 minutes before the first part opens it at 00:00.
 */
export function seekFor(at: Date | string | undefined | null, parts: RecordingPart[]): { segment: number; seconds: number; label: string } | null {
  if (!at || !parts.length) return null;
  const t = new Date(at).getTime();
  if (!Number.isFinite(t)) return null;
  const sorted = [...parts].sort((a, b) => a.startedAt - b.startedAt);
  const rec = sorted.filter((p) => p.startedAt <= t).at(-1) ?? (sorted[0].startedAt - t < 3 * 60_000 ? sorted[0] : null);
  if (!rec) return null;
  const seconds = Math.max(0, (t - rec.startedAt) / 1000 - 1);
  const mmss = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  return { segment: rec.segment, seconds, label: `${parts.length > 1 ? `part ${rec.segment + 1} ` : ""}${mmss}` };
}

// --- "It is tried again automatically" (GrowthValley's evaluation retry) -------------------------

/** GrowthValley's note after a failed score that is retried by itself. */
export const RETRY_NOTE = " It is tried again automatically in a few minutes.";

/** The note when the failed scoring is tried again automatically (only a run the system started), else "". */
export function retryNote(ev: { state: string; trigger?: string; retry?: boolean }): string {
  return ev.state === "failed" && ev.retry === true && ev.trigger !== "hr" ? RETRY_NOTE : "";
}

/**
 * "Prepared by AI for this candidate (from the job and their resume); not asked yet." (GrowthValley's
 * wording by plan.resumeUsed). An interview prepared before that was recorded gets the neutral wording.
 */
export function preparedText(plan: { resumeUsed?: boolean } | null | undefined): string {
  const from = plan?.resumeUsed === true ? " (from the job and their resume)" : plan?.resumeUsed === false ? " (from the job and the application)" : "";
  return `Prepared by AI for this candidate${from}; not asked yet.`;
}

/** "Fixed set" questions and the test of a fixed question set ("Questions" row), GrowthValley's words. */
export function fixedSetText(plan: { fixedSet?: string; mcqReused?: boolean } | null | undefined): { main: string; test: string | null } | null {
  if (!plan?.fixedSet) return null;
  return {
    main: "Fixed question set (the job's approved questions, word for word)",
    test: plan.mcqReused ? "Same multiple-choice test as other candidates of this job" : null,
  };
}
