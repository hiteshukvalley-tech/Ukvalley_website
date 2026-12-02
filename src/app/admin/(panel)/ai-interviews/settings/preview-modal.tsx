"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Eye, Loader2, RefreshCw, X } from "lucide-react";
import { previewQuestionsAction, type PreviewData } from "./extras-actions";

// "Preview questions" (GrowthValley's AiPreviewModal): the AI writes a sample plan
// for the job (or the default settings) and candidate type, exactly as for a real
// interview but without a candidate or resume. Nothing is saved.

type Kind = "fresher" | "experienced";
const btn = "inline-flex items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";

export function PreviewButtons({ careerSlug = null, jobTitle = "", small = false }: { careerSlug?: string | null; jobTitle?: string; small?: boolean }) {
  const [open, setOpen] = useState<Kind | null>(null);
  return (
    <span className="flex flex-wrap gap-2">
      {(["fresher", "experienced"] as const).map((t) => (
        <button key={t} type="button" className={`${btn} ${small ? "h-8 text-xs" : "h-9"}`} onClick={() => setOpen(t)}>
          <Eye className="h-3.5 w-3.5" /> Preview questions ({t})
        </button>
      ))}
      {open && <PreviewModal careerSlug={careerSlug} jobTitle={jobTitle} initial={open} onClose={() => setOpen(null)} />}
    </span>
  );
}

function PreviewModal({ careerSlug, jobTitle, initial, onClose }: { careerSlug: string | null; jobTitle: string; initial: Kind; onClose: () => void }) {
  const [type, setType] = useState<Kind>(initial);
  const [state, setState] = useState<{ loading: boolean; data: PreviewData | null; error: string }>({ loading: true, data: null, error: "" });

  const run = useCallback(
    (t: Kind) => {
      setState({ loading: true, data: null, error: "" });
      previewQuestionsAction(careerSlug, t)
        .then((r) => setState(r.ok ? { loading: false, data: r.data, error: "" } : { loading: false, data: null, error: r.message }))
        .catch(() => setState({ loading: false, data: null, error: "Could not write the preview. Please try again." }));
    },
    [careerSlug]
  );
  useEffect(() => {
    // The first preview starts when the dialog opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    run(initial);
  }, [run, initial]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const { loading, data, error } = state;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="preview-title" data-lenis-prevent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-uk-line bg-uk-card p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="preview-title" className="font-heading text-lg font-semibold text-uk-heading">Preview questions: {jobTitle || "default settings"}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-uk-line p-0.5" role="group" aria-label="Candidate type">
            {(["fresher", "experienced"] as const).map((k) => (
              <button key={k} type="button" aria-pressed={type === k} disabled={loading} onClick={() => { setType(k); run(k); }} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${type === k ? "bg-uk-blue text-uk-white" : "text-uk-body hover:bg-uk-surface-2"}`}>
                {k === "fresher" ? "Fresher" : "Experienced"}
              </button>
            ))}
          </div>
          <button type="button" className={`${btn} h-8 text-xs`} disabled={loading} onClick={() => run(type)}><RefreshCw className="h-3.5 w-3.5" /> Write again</button>
        </div>
        <p className="mt-2 text-xs text-uk-muted">A sample from the current settings{jobTitle ? " of this job" : ""}, without a resume. Real interviews are written for each candidate. Nothing is saved; each preview uses Claude credit.</p>

        {loading && <p className="mt-6 flex items-center gap-2 text-sm text-uk-body" role="status"><Loader2 className="h-4 w-4 animate-spin" /> The AI is writing the questions. This takes up to half a minute…</p>}
        {error && <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {error}</p>}
        {data && (
          <div className="mt-4 space-y-5">
            {!data.enabled && <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">AI interviews are switched off{jobTitle ? " for this job" : ""}: candidates don&apos;t get them yet.</p>}
            <p className="text-sm text-uk-body">
              {data.questions.length} spoken questions{data.questions.some((q) => q.fromHr) ? ` (${data.questions.filter((q) => q.fromHr).length} from HR)` : ""} · {data.difficulty} difficulty · about {data.durationMinutes} minutes
              {data.mcq.length ? ` · ${data.mcq.length} multiple-choice` : ""}
            </p>
            {data.greeting && <p className="rounded-lg bg-uk-surface-2 px-4 py-3 text-sm italic text-uk-body">AI: {data.greeting}</p>}
            <ol className="list-decimal space-y-3 pl-5 text-sm">
              {data.questions.map((q, n) => (
                <li key={n}>
                  <span className="text-uk-heading">{q.text}</span>
                  {q.fromHr && <span className="ml-2 inline-flex rounded-full bg-uk-blue/10 px-2 py-0.5 text-[11px] font-semibold text-uk-blue">HR&apos;s question</span>}
                  <span className="block text-xs text-uk-muted">{q.section}{q.purpose ? ` · ${q.purpose}` : ""}</span>
                </li>
              ))}
            </ol>
            {data.mcq.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-uk-heading">Multiple-choice test</h3>
                <ol className="mt-2 space-y-3 text-sm">
                  {data.mcq.map((m, n) => (
                    <li key={n}>
                      <p className="font-medium text-uk-heading">{n + 1}. {m.question}</p>
                      <ul className="mt-1 space-y-0.5">
                        {m.options.map((o, j) => (
                          <li key={j} className={j === m.answer ? "text-emerald-700 dark:text-emerald-300" : "text-uk-body"}>
                            {j === m.answer ? "✓" : "·"} {o}{j === m.answer && <span className="sr-only"> (correct answer)</span>}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
        <div className="mt-6 flex justify-end"><button type="button" className={`${btn} h-10`} onClick={onClose}>Close</button></div>
      </div>
    </div>,
    document.body
  );
}
