"use client";

import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "@/components/site/intent-link";
import { ArrowRight, Sparkles } from "lucide-react";

// On the application page after "Next round and schedule" (?aiPrefill=<interview id>):
// GrowthValley's "Next round from the AI interview". The form below is already filled in
// (status Next Round, round "Round 2", the agenda, the AI summary in an empty note).

export type PrefillView = { interviewId: string; status: string; statusLabel: string; round: string; agenda: string; notes: string; topics: string[] };

export function NextRoundPanel({ prefill, canEmail }: { prefill: PrefillView; canEmail: boolean }) {
  const [shown, setShown] = useState(true);
  const router = useRouter();
  const path = usePathname();
  if (!shown) return null;
  return (
    <section id="ai-next-round" data-testid="ai-next-round" className="scroll-mt-20 rounded-2xl border border-emerald-500/40 bg-uk-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
          <h2 className="font-heading text-lg font-semibold text-uk-heading">Next round from the AI interview</h2>
        </div>
        <button
          type="button"
          className="rounded-lg px-2.5 py-1 text-sm font-medium text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading"
          onClick={() => {
            setShown(false);
            router.replace(path, { scroll: false });
          }}
        >
          Hide
        </button>
      </div>
      <p className="mt-1 text-sm text-uk-muted">
        The status below is set to <strong className="text-uk-heading">{prefill.statusLabel}</strong>
        {canEmail ? " with the round and agenda filled in in the interview details" : ""}
        {prefill.notes ? ", and the AI summary is in the internal note if it was empty" : ""}.{" "}
        {canEmail ? "Choose the date, time, mode and interviewers, then save and send." : "Email is not set up, so the interview details and email can't be sent from here: save the status and arrange the interview yourself."}
      </p>
      {prefill.topics.length > 0 && (
        <div className="mt-3">
          <h3 className="text-sm font-semibold text-uk-heading">Topics to explore</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-uk-body">{prefill.topics.map((t, n) => <li key={n}>{t}</li>)}</ul>
        </div>
      )}
      {prefill.notes && <p className="mt-3 whitespace-pre-line rounded-xl bg-uk-surface-2 px-4 py-3 text-xs text-uk-body">{prefill.notes}</p>}
      <Link href={`/admin/ai-interviews/${prefill.interviewId}`} className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-uk-blue hover:underline">
        Open the AI interview <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    </section>
  );
}
