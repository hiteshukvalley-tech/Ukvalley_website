"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { inviteManyAction, inviteOneAction } from "./actions";
import { btnSecondary } from "./ui";

/**
 * "Send booking link" for one application. Drop it anywhere HR decides on a
 * candidate (AI interview report, after "Next round"): it emails the Round 2
 * booking link, or the same link again when one is open and not booked.
 */
export function SendBookingLinkButton({ applicationId, text = "Send booking link", className = btnSecondary }: { applicationId: string; text?: string; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await inviteOneAction(applicationId);
          toast.result(r, "Booking link sent");
          router.refresh();
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {text}
    </button>
  );
}

/** Bulk action for a list of selected applications (e.g. the applicants table): sends each its booking link. */
export function SendBookingLinksBulkButton({ applicationIds, onDone, className = btnSecondary }: { applicationIds: string[]; onDone?: () => void; className?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const n = applicationIds.length;
  return (
    <button
      type="button"
      className={className}
      disabled={pending || !n}
      onClick={() =>
        start(async () => {
          const r = await inviteManyAction(applicationIds);
          toast.result(r, "Booking links sent");
          router.refresh();
          if (r.ok) onDone?.();
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send Round 2 booking link{n === 1 ? "" : "s"}
    </button>
  );
}
