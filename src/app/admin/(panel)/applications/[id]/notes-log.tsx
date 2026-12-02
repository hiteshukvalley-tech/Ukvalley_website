"use client";

import { useMemo, useState, useTransition } from "react";
import { Loader2, Plus, StickyNote, Trash2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { addNoteAction, deleteNoteAction } from "../actions";

const NOTE_MAX = 1000;
/** One click puts the text in the box (HR can add to it before saving). */
export const QUICK_NOTES = [
  "Called, no answer",
  "Called, will call back",
  "Asked for an updated resume",
  "Notice period: ",
  "Expected salary too high",
  "Good communication",
  "Not interested any more",
  "Shared with the hiring manager",
];

export type NoteView = { id: string; text: string; by: string; byId: string; at: string };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/**
 * Notes log (as GrowthValley): dated, signed notes with quick notes. The writer
 * (or a full-access admin) can delete a note. The older single internal note
 * is shown under it.
 */
export function NotesLog({ id, initial, me, fullAdmin, oldNote }: { id: string; initial: NoteView[]; me: string; fullAdmin: boolean; oldNote: string }) {
  const [list, setList] = useState(initial);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const notes = useMemo(() => [...list].reverse(), [list]);
  const toViews = (n: { id: string; text: string; by: string; byId: string; at: Date | string }[]) => n.map((x) => ({ ...x, at: new Date(x.at).toISOString() }));

  const add = () => {
    const t = text.trim();
    if (!t) return setError("Write the note first.");
    if (t.length > NOTE_MAX) return setError(`A note must be ${NOTE_MAX} characters or fewer.`);
    setError("");
    start(async () => {
      const r = await addNoteAction(id, t);
      if (!r.ok) return setError(r.message);
      setList(toViews(r.notes));
      setText("");
      toast.success("Note added.");
    });
  };
  const remove = async (n: NoteView) => {
    if (!(await confirmDialog(`Delete this note? “${n.text.slice(0, 80)}${n.text.length > 80 ? "…" : ""}”`, { title: "Delete note?", confirmLabel: "Delete", danger: true }))) return;
    start(async () => {
      const r = await deleteNoteAction(id, n.id);
      if (!r.ok) return void toast.error(r.message);
      setList(toViews(r.notes));
      toast.success("Note deleted.");
    });
  };
  const quick = (q: string) => {
    setText((t) => (t.trim() ? `${t.trim()}. ${q}` : q).slice(0, NOTE_MAX));
    setError("");
    document.getElementById("note-new")?.focus();
  };

  return (
    <section data-testid="notes-log" className="rounded-2xl border border-uk-line bg-uk-card p-6" aria-labelledby="notes-h">
      <div className="flex items-center gap-2">
        <StickyNote className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
        <h2 id="notes-h" className="font-heading text-lg font-semibold text-uk-heading">
          Notes {notes.length > 0 && <span className="text-sm font-normal text-uk-muted">({notes.length})</span>}
        </h2>
      </div>
      <p className="mt-1 text-sm text-uk-muted">Each note is saved with your name and the time. Only HR sees them.</p>
      <div className="mt-4">
        <div className="flex flex-wrap gap-1.5" aria-label="Quick notes">
          {QUICK_NOTES.map((q) => (
            <button key={q} type="button" className="rounded-full border border-uk-line px-2.5 py-1 text-xs text-uk-body hover:border-uk-blue/50 hover:text-uk-blue" onClick={() => quick(q)}>
              {q.trim().replace(/:$/, "")}
            </button>
          ))}
        </div>
        <label htmlFor="note-new" className="sr-only">New note</label>
        <textarea
          id="note-new"
          rows={2}
          maxLength={NOTE_MAX}
          placeholder="Write a note (Ctrl+Enter to add)"
          value={text}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? "note-err" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              add();
            }
          }}
          className="mt-2 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-uk-muted">{text.length} / {NOTE_MAX}</span>
          <button type="button" onClick={add} disabled={busy || !text.trim()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Add note
          </button>
        </div>
        {error && <p id="note-err" role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
      {notes.length > 0 ? (
        <ul className="mt-4 divide-y divide-uk-line border-t border-uk-line">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-line break-words text-sm text-uk-heading">{n.text}</p>
                <p className="mt-0.5 text-xs text-uk-muted">{n.by || "Someone"} · {when(n.at)}</p>
              </div>
              {(n.byId === me || fullAdmin) && (
                <button type="button" onClick={() => remove(n)} aria-label="Delete note" title="Delete note" className="shrink-0 rounded-lg p-1.5 text-uk-muted hover:bg-uk-surface-2 hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-uk-muted">No notes yet.</p>
      )}
      {oldNote && (
        <div className="mt-4 rounded-lg bg-uk-surface-2 px-4 py-3 text-xs text-uk-body">
          <span className="font-semibold">Internal note (Hiring status box): </span>
          <span className="whitespace-pre-line">{oldNote}</span>
        </div>
      )}
    </section>
  );
}
