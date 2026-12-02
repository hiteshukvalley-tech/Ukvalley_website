// How the HR pages read an interview (GrowthValley's HR panel): the current HR
// decision (Next round / On hold / Not selected), the AI result (pass, fail,
// too few answers, not scored), no-shows and the list filters built on them.
// Pure and client-safe: the pages, the store's list query and the exports share it.

export const CURRENT_DECISIONS = ["next_round", "hold", "reject"] as const;
export type CurrentDecision = (typeof CURRENT_DECISIONS)[number];
export const currentDecisionLabel: Record<CurrentDecision, string> = { next_round: "Next round", hold: "On hold", reject: "Not selected" };
export const isCurrentDecision = (v: unknown): v is CurrentDecision => typeof v === "string" && (CURRENT_DECISIONS as readonly string[]).includes(v);

/** `hr.current` (the decision in force), as the decisions code stores it. */
export type HrCurrent = {
  decision: CurrentDecision;
  note?: string;
  by?: string;
  at?: Date | string;
  notifyCandidate?: boolean;
  appliedStatus?: string;
  appliedFrom?: string;
} | null;

type HrLike = { hr?: { current?: HrCurrent; decisions?: { kind: string; by?: string; at?: Date | string; note?: string }[] } | null };

// Decisions recorded before `hr.current` existed.
const LEGACY: Record<string, CurrentDecision> = { next_round: "next_round", shortlist: "next_round", reject: "reject", hold: "hold" };

/** The HR decision in force, or null ("Not decided yet"). */
export function currentDecisionOf(i: HrLike): { decision: CurrentDecision; by: string; at: Date | null; note: string } | null {
  const hr = i.hr ?? {};
  if ("current" in hr && hr.current !== undefined) {
    const c = hr.current;
    return c && isCurrentDecision(c.decision) ? { decision: c.decision, by: c.by ?? "", at: c.at ? new Date(c.at) : null, note: c.note ?? "" } : null;
  }
  const last = [...(hr.decisions ?? [])].reverse().find((d) => d.kind !== "comment");
  const d = last ? LEGACY[last.kind] : undefined;
  return d && last ? { decision: d, by: last.by ?? "", at: last.at ? new Date(last.at) : null, note: last.note ?? "" } : null;
}

/** The same rule as a MongoDB aggregation expression (null = not decided yet). */
export const decisionExpr = {
  $cond: [
    { $eq: [{ $type: "$hr.current" }, "missing"] },
    {
      $let: {
        vars: { k: { $last: { $filter: { input: { $ifNull: ["$hr.decisions.kind", []] }, cond: { $ne: ["$$this", "comment"] } } } } },
        in: {
          $switch: {
            branches: [
              { case: { $in: ["$$k", ["next_round", "shortlist"]] }, then: "next_round" },
              { case: { $eq: ["$$k", "reject"] }, then: "reject" },
              { case: { $eq: ["$$k", "hold"] }, then: "hold" },
            ],
            default: null,
          },
        },
      },
    },
    { $ifNull: ["$hr.current.decision", null] },
  ],
} as const;

// --- AI result ---------------------------------------------------------------------------------------

export const RESULT_FILTERS = ["pass", "fail", "insufficient", "unscored", "review", "no_show"] as const;
export type ResultFilter = (typeof RESULT_FILTERS)[number];
export const resultFilterLabel: Record<ResultFilter, string> = {
  pass: "Above the passing score",
  fail: "Below the passing score",
  insufficient: "Too few answers",
  unscored: "Not scored yet",
  review: "Needs review",
  no_show: "No-show (expired, never started)",
};
export const isResultFilter = (v: unknown): v is ResultFilter => typeof v === "string" && (RESULT_FILTERS as readonly string[]).includes(v);

type EvalLike = { evaluation?: { state?: string; result?: { overall?: number; passingScore?: number; insufficient?: boolean; result?: string } | null } | null };

export type AiResult = "pass" | "fail" | "insufficient" | null;

/** pass / fail against the interview's passing score, "insufficient" with too few answers, null when not scored. */
export function aiResultOf(i: EvalLike): AiResult {
  const ev = i.evaluation;
  const r = ev?.result;
  if (ev?.state !== "done" || !r) return null;
  if (r.insufficient === true || r.result === "insufficient") return "insufficient";
  if (typeof r.overall !== "number") return null;
  return r.overall >= (r.passingScore ?? 0) ? "pass" : "fail";
}

/** A no-show: the link closed and the interview was never started. */
export const isNoShow = (i: { status: string; startedAt?: Date | null }) => i.status === "missed" || (i.status === "expired" && !i.startedAt);

const INSUFFICIENT = { $or: [{ "evaluation.result.insufficient": true }, { "evaluation.result.result": "insufficient" }] };

/** MongoDB filter for one result filter. */
export function resultFilterOf(r: ResultFilter): Record<string, unknown> {
  switch (r) {
    case "pass":
      return { "evaluation.state": "done", $nor: [INSUFFICIENT], $expr: { $gte: ["$evaluation.result.overall", { $ifNull: ["$evaluation.result.passingScore", 0] }] } };
    case "fail":
      return { "evaluation.state": "done", $nor: [INSUFFICIENT], $expr: { $lt: ["$evaluation.result.overall", { $ifNull: ["$evaluation.result.passingScore", 0] }] } };
    case "insufficient":
      return { "evaluation.state": "done", ...INSUFFICIENT };
    case "unscored":
      return { "evaluation.state": { $ne: "done" } };
    case "review":
      return { needsReview: true };
    case "no_show":
      return { $or: [{ status: "missed" }, { status: "expired", startedAt: { $exists: false } }] };
  }
}

/** The decision filter: a decision, or "none" (not decided yet). */
export const DECISION_FILTERS = [...CURRENT_DECISIONS, "none"] as const;
export type DecisionFilter = (typeof DECISION_FILTERS)[number];
export const isDecisionFilter = (v: unknown): v is DecisionFilter => typeof v === "string" && (DECISION_FILTERS as readonly string[]).includes(v);
export const decisionFilterOf = (d: DecisionFilter): Record<string, unknown> => ({ $expr: { $eq: [decisionExpr, d === "none" ? null : d] } });

/** AI recommendation → the HR decision it agrees with (for "AI and HR agreement"). */
export const agreesWith: Record<string, CurrentDecision> = { strongly_recommended: "next_round", recommended: "next_round", hold: "hold", not_recommended: "reject" };

// --- link opened ---------------------------------------------------------------------------------------

type When = Date | string | null | undefined;
type OpenLike = {
  linkOpenedAt?: When;
  startedAt?: When;
  consent?: { at?: When } | null;
  deviceCheck?: { at?: When } | null;
  accommodation?: { requestedAt?: When } | null;
};
const validDate = (v: When): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * When the candidate first opened their link: `linkOpenedAt` (set by the interview page) when
 * recorded, else the earliest sign they did (consent, device check, accommodation request, start),
 * for interviews from before it was recorded. null: not opened yet.
 */
export function linkOpenedAtOf(i: OpenLike): Date | null {
  const exact = validDate(i.linkOpenedAt);
  if (exact) return exact;
  const signs = [i.consent?.at, i.deviceCheck?.at, i.accommodation?.requestedAt, i.startedAt].map(validDate).filter((d): d is Date => !!d);
  return signs.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}

/** The candidate page's steps before the interview starts (portalStep.step), in HR's words. */
export const PORTAL_STEP_LABEL: Record<string, string> = {
  welcome: "Welcome page",
  consent: "Consent (recording and privacy notice)",
  device: "Camera and microphone check",
  ready: "Ready to start (rules)",
  help: "“I need another way to interview”",
};

type StuckLike = OpenLike & {
  status?: string;
  portalStep?: { step?: string; at?: When; note?: string } | null;
  deviceCheck?: { at?: When; camera?: boolean; microphone?: boolean; error?: string } | null;
};

/**
 * Where a candidate who opened the link but never started stopped, in plain words for HR (QA #27:
 * links opened, nobody started, nobody knew why). Empty when the link isn't opened or the
 * interview has started.
 */
export function stuckAtText(i: StuckLike): string {
  if (i.startedAt || !isLinkOpened(i)) return "";
  const dc = i.deviceCheck;
  const step = i.portalStep?.step ?? "";
  const note = i.portalStep?.note?.trim();
  const where = PORTAL_STEP_LABEL[step];
  if (dc && !(dc.camera && dc.microphone)) return `Stopped at the camera and microphone check: it failed${dc.error ? ` (${dc.error})` : ""}.`;
  if (where) return `Stopped at: ${where}${note ? ` (${note})` : ""}.`;
  if (dc) return "Passed the camera and microphone check but did not press Start.";
  if (i.consent) return "Accepted the consent, then stopped before the camera and microphone check finished.";
  return "Opened the link, did not accept the consent.";
}

/** Whether the candidate has opened their link (also true for an old record with consent etc. but no time). */
export const isLinkOpened = (i: OpenLike): boolean =>
  !!linkOpenedAtOf(i) || !!(i.consent || i.deviceCheck || i.startedAt || i.accommodation);

