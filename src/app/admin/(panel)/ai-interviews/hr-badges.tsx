import { currentDecisionLabel, type CurrentDecision } from "@/lib/ai-interview/hr-view";

// Badges for GrowthValley's HR views (always a text label next to the colour).

const tone: Record<CurrentDecision, string> = {
  next_round: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  hold: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  reject: "bg-uk-surface-2 text-uk-body",
};

/** The HR decision in force, or "Not decided" (GrowthValley's DecisionBadge). */
export function DecisionBadge({ d }: { d: CurrentDecision | null }) {
  if (!d) return <span className="text-xs text-uk-muted">Not decided</span>;
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone[d]}`}>{currentDecisionLabel[d]}</span>;
}

/** AI result against the passing score. */
export function ResultText({ result }: { result: "pass" | "fail" | "insufficient" | null }) {
  if (!result) return <span className="text-xs text-uk-muted">Not scored</span>;
  const t = { pass: ["Above passing", "text-emerald-700 dark:text-emerald-300"], fail: ["Below passing", "text-red-700 dark:text-red-300"], insufficient: ["Too few answers", "text-amber-700 dark:text-amber-300"] }[result];
  return <span className={`text-xs font-medium ${t[1]}`}>{t[0]}</span>;
}

/** Fresher / Experienced (GrowthValley's TypeBadge). */
export function TypeBadge({ type }: { type: "fresher" | "experienced" }) {
  return (
    <span className={`inline-block max-w-full truncate whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${type === "fresher" ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"}`}>
      {type === "fresher" ? "Fresher" : "Experienced"}
    </span>
  );
}

/** Set by an automation rule (GrowthValley's NeedsReviewBadge). */
export function NeedsReviewBadge() {
  return (
    <span className="inline-block max-w-full truncate whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300" title="Marked by an automation rule: the AI score is below the review score. Never a rejection.">
      Needs review
    </span>
  );
}
