"use client";

import { useState } from "react";
import type { AiDecision } from "@/lib/ai-interview/decision";
import type { Integrity } from "@/lib/ai-interview/integrity";
import { NextRoundDialog, QuickDecisionDialog } from "../hr-dialogs";

const btn = "inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-50";

/**
 * The decisions on an "Awaiting decision" card (GrowthValley's inbox): Next round (who sets the
 * Round 2 time), On hold and Not selected, each with a note, the application status and an
 * optional email to the candidate. The card leaves the inbox once decided.
 */
export function QuickDecision({ id, name, integrity }: { id: string; name: string; integrity: Integrity }) {
  const [open, setOpen] = useState<AiDecision | null>(null);
  const target = { id, name, integrity };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-uk-line pt-3">
      <button type="button" onClick={() => setOpen("next_round")} className={`${btn} bg-uk-blue text-uk-white hover:opacity-90`} data-testid="inbox-next-round">Next round</button>
      <button type="button" onClick={() => setOpen("hold")} className={`${btn} border border-amber-500/40 text-amber-800 hover:bg-amber-500/10 dark:text-amber-300`}>Hold</button>
      <button type="button" onClick={() => setOpen("reject")} className={`${btn} border border-red-500/40 text-red-700 hover:bg-red-500/10 dark:text-red-300`}>Reject</button>
      {open === "next_round" && <NextRoundDialog interview={target} onClose={() => setOpen(null)} />}
      {(open === "hold" || open === "reject") && <QuickDecisionDialog interview={target} decision={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
