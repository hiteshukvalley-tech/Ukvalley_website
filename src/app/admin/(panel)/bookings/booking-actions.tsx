"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send, X } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { cancelBookingAction, inviteOneAction } from "./actions";
import { Modal, btnDanger, btnGhost, btnPrimary, btnSecondary, check, input, label } from "./ui";

/** "Send again" / "New link" and "Cancel" for one booking row (Round 2 bookings, application card). */
export function BookingRowActions({ id, applicationId, status, candidateName, compact = true }: { id: string; applicationId: string; status: string; candidateName: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [cancelOpen, setCancelOpen] = useState(false);
  const resend = () =>
    start(async () => {
      const r = await inviteOneAction(applicationId);
      toast.result(r, "Booking link sent");
      router.refresh();
    });
  const btn = compact ? btnGhost : btnSecondary;
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {["invited", "expired", "cancelled"].includes(status) && (
        <button type="button" className={btn} disabled={pending} onClick={resend}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} {status === "invited" ? "Send again" : "New link"}
        </button>
      )}
      {["invited", "booked"].includes(status) && (
        <button type="button" className={`${btn} text-rose-600 dark:text-rose-400`} onClick={() => setCancelOpen(true)}>
          <X className="h-3.5 w-3.5" /> Cancel
        </button>
      )}
      {cancelOpen && <CancelBookingModal id={id} booked={status === "booked"} candidateName={candidateName} onClose={() => setCancelOpen(false)} />}
    </div>
  );
}

/** Cancel a booked interview (and its interview on the application) or a link not booked yet. */
export function CancelBookingModal({ id, booked, candidateName, onClose }: { id: string; booked: boolean; candidateName: string; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      const r = await cancelBookingAction(id, reason, booked && notify);
      toast.result(r, booked ? "Booking and interview cancelled" : "Link cancelled");
      if (r.ok) {
        router.refresh();
        onClose();
      }
    });
  return (
    <Modal
      title={booked ? `Cancel ${candidateName}’s interview?` : `Cancel ${candidateName}’s booking link?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>Keep it</button>
          <button type="button" className={btnDanger} disabled={pending} onClick={submit}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} Cancel {booked ? "interview" : "link"}
          </button>
        </>
      }
    >
      <p className="text-sm text-uk-body">
        {booked
          ? "The time becomes free for other candidates, the interviewer’s calendar invite is withdrawn and the interview is marked cancelled on the application."
          : "The link stops working. You can send a new one later."}
      </p>
      <label htmlFor={`cancel-reason-${id}`} className={`${label} mt-4`}>Reason (optional)</label>
      <textarea id={`cancel-reason-${id}`} className={`${input} h-auto py-2`} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      {booked && (
        <label className="mt-3 flex items-center gap-2 text-sm text-uk-body">
          <input type="checkbox" className={check} checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email the candidate that the interview is cancelled
        </label>
      )}
    </Modal>
  );
}

/**
 * The application page's Round 2 card actions, as GrowthValley's BookingCard:
 * "Send booking link" / "Send the link again", and "Cancel interview" / "Cancel
 * link" after a confirmation (a booked candidate is emailed the cancel).
 */
export function BookingCardActions({ id, applicationId, status }: { id: string; applicationId: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const booked = status === "booked";
  const send = () =>
    start(async () => {
      const r = await inviteOneAction(applicationId);
      toast.result(r, "Booking link sent");
      router.refresh();
    });
  const cancel = () =>
    start(async () => {
      const r = await cancelBookingAction(id, "", booked);
      if (r.ok) toast.success(booked ? "Interview cancelled" : "Link cancelled");
      else toast.error(r.message);
      setConfirmOpen(false);
      router.refresh();
    });
  return (
    <div className="flex flex-wrap gap-2">
      {!booked && (
        <button type="button" className={btnPrimary} disabled={pending} onClick={send}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {status === "invited" ? "Send the link again" : "Send booking link"}
        </button>
      )}
      {(status === "invited" || booked) && (
        <button type="button" className={`${btnGhost} text-rose-600 dark:text-rose-400`} disabled={pending} onClick={() => setConfirmOpen(true)}>
          <X className="h-3.5 w-3.5" /> {booked ? "Cancel interview" : "Cancel link"}
        </button>
      )}
      {confirmOpen && (
        <Modal
          title={booked ? "Cancel this booked interview?" : "Cancel the booking link?"}
          onClose={() => setConfirmOpen(false)}
          footer={
            <>
              <button type="button" className={btnSecondary} onClick={() => setConfirmOpen(false)}>Cancel</button>
              <button type="button" className={btnDanger} disabled={pending} onClick={cancel}>
                {pending && <Loader2 className="h-4 w-4 animate-spin" />} {booked ? "Cancel interview" : "Cancel link"}
              </button>
            </>
          }
        >
          <p className="text-sm text-uk-body">
            {booked
              ? "The time becomes free for others, the interviewer’s invite is withdrawn and the candidate is emailed that the interview is cancelled."
              : "The link stops working. You can send a new one later."}
          </p>
        </Modal>
      )}
    </div>
  );
}
