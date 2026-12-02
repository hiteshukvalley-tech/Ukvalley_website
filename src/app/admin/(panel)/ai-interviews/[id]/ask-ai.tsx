"use client";

import { useState, useTransition } from "react";
import { CircleAlert, Loader2, Sparkles } from "lucide-react";
import { askAiAction } from "../actions";

// "Ask AI about this candidate" (GrowthValley v3): answers come only from this
// interview, with the transcript questions they rest on (click to show one).

type Entry = { question: string; answer: string; citations: number[]; by: string; at: string };
const SUGGESTIONS = ["Did they mention testing?", "What are the biggest risks?", "How strong is their core technical knowledge?"];
const ASK_MAX = 500;
const fmt = (d: string) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Scrolls to transcript question Qn and highlights it for a moment. */
function showQuestion(n: number) {
  const el = document.getElementById(`ai-q-${n}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("ring-2", "ring-uk-blue", "rounded-lg");
  setTimeout(() => el.classList.remove("ring-2", "ring-uk-blue", "rounded-lg"), 2500);
}

export function AskAi({ id, initial, canAsk }: { id: string; initial: Entry[]; canAsk: boolean }) {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<Entry[]>(initial);
  const [problem, setProblem] = useState("");
  const [pending, start] = useTransition();

  const ask = (q?: string) => {
    const text = (q ?? question).trim();
    if (!text) return;
    setProblem("");
    start(async () => {
      const r = await askAiAction(id, text);
      const entry = r.ok ? r.entry : undefined;
      if (entry) {
        setHistory((h) => [entry, ...h]);
        setQuestion("");
      } else setProblem(r.message);
    });
  };

  return (
    <div>
      <p className="text-sm text-uk-muted">Answers come only from this interview (transcript, test and AI report); the AI says so when the interview does not show something. Click a question number to see it in the transcript.</p>
      {!canAsk ? (
        <p className="mt-3 text-sm text-uk-muted">Available once the candidate has answered a question.</p>
      ) : (
        <form className="mt-3" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <label htmlFor="ask-q" className="sr-only">Your question</label>
          <textarea id="ask-q" rows={2} maxLength={ASK_MAX} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. How did they explain their last project?" className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring" />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" disabled={pending} onClick={() => ask(s)} className="rounded-full border border-uk-line px-2.5 py-1 text-xs text-uk-body hover:bg-uk-surface-2">{s}</button>
              ))}
            </span>
            <span className="flex items-center gap-3">
              <span className="text-xs text-uk-muted">{question.length}/{ASK_MAX}</span>
              <button type="submit" disabled={pending || !question.trim()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-3 text-sm font-semibold text-uk-white disabled:opacity-60">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Ask
              </button>
            </span>
          </div>
        </form>
      )}
      {pending && <p role="status" className="mt-3 text-sm text-uk-muted">The AI is reading the interview…</p>}
      {problem && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {problem}
        </p>
      )}
      {history.length > 0 && (
        <ol className="mt-4 space-y-3">
          {history.map((h, n) => (
            <li key={`${h.at}-${n}`} className="rounded-lg border border-uk-line p-4">
              <p className="text-sm font-semibold text-uk-heading">{h.question}</p>
              <p className="mt-1 whitespace-pre-line text-sm text-uk-body">{h.answer}</p>
              {h.citations.length > 0 && (
                <span className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-uk-muted">Based on:</span>
                  {h.citations.map((c) => (
                    <button key={c} type="button" onClick={() => showQuestion(c)} title={`Show question ${c} in the transcript`} className="rounded-full bg-uk-blue/12 px-2 py-0.5 text-[11px] font-semibold text-uk-blue hover:bg-uk-blue/20">Q{c}</button>
                  ))}
                </span>
              )}
              <p className="mt-2 text-xs text-uk-muted">{h.by || "HR"} · {fmt(h.at)}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
