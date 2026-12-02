"use client";

import { useState, useTransition } from "react";
import { Check, Loader2, Plus, RotateCw, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/admin/toast";
import { HR_COMMENT_MAX } from "@/lib/ai-interview/types";
import { addTeamNoteAction, answerAccommodationAction, resendNotificationAction } from "./extras-actions";

// Client parts of the interview page's extra cards (GrowthValley's AiDetailExtras).

const area = "block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring";
const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium disabled:opacity-50";

/** "Add a note" under Team notes. */
export function AddTeamNote({ id }: { id: string }) {
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const save = () =>
    start(async () => {
      const r = await addTeamNoteAction(id, text).catch(() => ({ ok: false, message: "Could not save the note." }));
      toast.result(r, "Note added.");
      if (r.ok) {
        setText("");
        router.refresh();
      }
    });
  return (
    <div className="space-y-2">
      <label htmlFor="team-note" className="block text-sm font-medium text-uk-heading">Add a note</label>
      <textarea id="team-note" rows={2} maxLength={HR_COMMENT_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Called the candidate: available from 1 December." className={area} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-uk-muted">{text.length}/{HR_COMMENT_MAX}</span>
        <button type="button" onClick={save} disabled={pending || text.trim().length < 2} className={`${btn} bg-uk-blue text-uk-white`}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add note
        </button>
      </div>
    </div>
  );
}

/** Accommodation request (GrowthValley's AccommodationCard): "Allow text-only interview" or "Arrange another way myself". */
export function AccommodationAnswer({ id }: { id: string }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "allow" | "decline">("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const answer = (a: "allow" | "decline") => {
    setBusy(a);
    start(async () => {
      const r = await answerAccommodationAction(id, a, note).catch(() => ({ ok: false, message: "Could not save the answer." }));
      toast.result(r, "Saved.");
      setBusy("");
      if (r.ok) router.refresh();
    });
  };
  return (
    <div className="mt-4 space-y-2">
      <label htmlFor="acc-note" className="block text-sm font-medium text-uk-heading">Note to the candidate (optional)</label>
      <textarea id="acc-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Questions will be shown on screen; type your answers." className={area} />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => answer("allow")} disabled={pending} className={`${btn} bg-uk-blue text-uk-white`}>
          {pending && busy === "allow" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Allow text-only interview
        </button>
        <button type="button" onClick={() => answer("decline")} disabled={pending} className={`${btn} border border-uk-line bg-uk-card text-uk-body hover:bg-uk-surface-2`}>
          {pending && busy === "decline" && <Loader2 className="h-4 w-4 animate-spin" />} Arrange another way myself
        </button>
      </div>
      <p className="text-xs text-uk-muted">&quot;Allow&quot; emails the candidate that they can take it without camera and microphone. Otherwise, contact them yourself (e.g. a phone interview).</p>
    </div>
  );
}

/** "Resend" on one line of the email log. */
export function ResendButton({ logId, failed }: { logId: string; failed: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await resendNotificationAction(logId).catch(() => ({ ok: false, message: "Could not send it again." }));
          toast.result(r, "Queued to send again.");
          if (r.ok) router.refresh();
        })
      }
      className="inline-flex h-7 items-center gap-1 rounded-md border border-uk-line px-2 text-xs font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-50"
    >
      {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : failed ? <RotateCw className="h-3 w-3" /> : <Send className="h-3 w-3" />} Resend
    </button>
  );
}
