import Link from "@/components/site/intent-link";
import { BellRing } from "lucide-react";
import type { NeedsActionData } from "@/lib/needs-action";
import { NEEDS_ACTION_SHORT, needsActionHref } from "@/lib/needs-action-rules";

/**
 * The dashboard's reminder (QA #5: "14 shortlisted 3+ days, 9 on hold 14+ days and
 * nothing reminds HR"): one line at the top when anyone waits too long at a step,
 * each count opening the applicants list filtered to it. The full "Needs action"
 * card below has the names. Nothing is shown when nobody is waiting.
 */
export function NeedsActionAlert({ data }: { data: NeedsActionData }) {
  if (data.dbError || data.total === 0) return null;
  const waiting = data.rules.filter((r) => r.count > 0);
  return (
    <div role="status" className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
      <BellRing className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">
          {data.total} {data.total === 1 ? "applicant is" : "applicants are"} waiting too long:
        </span>{" "}
        {waiting.map((r, i) => (
          <span key={r.key}>
            {i > 0 && " · "}
            <Link href={needsActionHref(r.key)} className="font-medium underline underline-offset-2 hover:no-underline" data-testid={`needs-alert-${r.key}`}>
              {r.count} {NEEDS_ACTION_SHORT[r.key]}
            </Link>
          </span>
        ))}
      </p>
      <a href="#needs-action-heading" className="shrink-0 text-xs font-semibold underline underline-offset-2 hover:no-underline">
        Details
      </a>
    </div>
  );
}
