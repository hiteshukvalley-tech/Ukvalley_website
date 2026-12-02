import { isAttentionQueue, isInterviewStatus, isRecommendation, isStatusTab, type ExperienceType, type StatusTab, type InterviewStatus, type Recommendation, type AttentionQueue } from "./types.ts";
import { isDecisionFilter, isResultFilter, type DecisionFilter, type ResultFilter } from "./hr-view.ts";

// The Schedule list's address parameters, read the same way by the page, the
// CSV export and the Excel export (only known values; anything else is ignored).

export type ScheduleFilters = {
  /** GrowthValley's status tab (?status=invited…); it wins over our own status of the same name */
  tab: StatusTab | "";
  /** one of our own statuses (?status=scheduled…, older links) */
  status: InterviewStatus | "";
  recommendation: Recommendation | "";
  experienceType: ExperienceType | "";
  position: string;
  q: string;
  sort: "schedule" | "score" | "created" | "deadline";
  queue: AttentionQueue | "";
  result: ResultFilter | "";
  decision: DecisionFilter | "";
  minScore: number;
};

/** The Sort menu, in GrowthValley's order and words (default: newest first). "schedule" (interview time) is still read from old links. */
export const SCHEDULE_SORTS = { created: "Newest first", score: "Highest AI score first", deadline: "Deadline (soonest first)" } as const;

export function readScheduleFilters(get: (k: string) => string | null | undefined): ScheduleFilters {
  const type = get("type");
  const sort = get("sort");
  const min = Math.floor(Number(get("minScore")));
  const status = get("status");
  return {
    tab: isStatusTab(status) ? status : "",
    status: !isStatusTab(status) && isInterviewStatus(status) ? status : "",
    recommendation: isRecommendation(get("recommendation")) ? (get("recommendation") as Recommendation) : "",
    experienceType: type === "fresher" || type === "experienced" ? type : "",
    position: (get("position") ?? "").trim().slice(0, 150),
    q: (get("q") ?? "").trim().slice(0, 100),
    sort: sort === "score" || sort === "schedule" || sort === "deadline" ? sort : "created",
    queue: isAttentionQueue(get("queue")) ? (get("queue") as AttentionQueue) : "",
    result: isResultFilter(get("result")) ? (get("result") as ResultFilter) : "",
    decision: isDecisionFilter(get("decision")) ? (get("decision") as DecisionFilter) : "",
    minScore: Number.isFinite(min) && min > 0 ? Math.min(100, min) : 0,
  };
}

/** The filters as address parameters (empty ones left out), e.g. for the export links. */
export function scheduleParams(f: ScheduleFilters): URLSearchParams {
  const { experienceType, minScore, sort, tab, status, ...rest } = f;
  const entries: [string, string][] = Object.entries({ status: tab || status, ...rest, type: experienceType, minScore: minScore ? String(minScore) : "", sort: sort === "created" ? "" : sort }).filter(
    ([, v]) => v
  ) as [string, string][];
  return new URLSearchParams(entries);
}
