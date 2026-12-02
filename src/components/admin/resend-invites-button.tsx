"use client";

import { useState, useTransition } from "react";
import { Loader2, Send } from "lucide-react";
import { resendUndeliveredInvitesAction } from "./email-health-actions";

/** "Send N invitation(s) again" in the email-health note (GrowthValley's EmailHealthBanner). */
export function ResendInvitesButton({ count }: { count: number }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setResult(await resendUndeliveredInvitesAction()))}
        className="inline-flex items-center gap-1.5 rounded-lg bg-uk-blue px-3 py-1.5 text-xs font-semibold text-uk-white transition-colors hover:bg-uk-blue/90 disabled:opacity-60"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        Send {count} invitation{count === 1 ? "" : "s"} again
      </button>
      {result && (
        <span role="status" className={result.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}>
          {result.message}
        </span>
      )}
    </span>
  );
}
