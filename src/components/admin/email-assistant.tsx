"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Check, ChevronDown, Loader2, Send, Sparkles, Undo2 } from "lucide-react";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { emailAssistantAction, hrAiReadyAction } from "@/app/admin/(panel)/hr-ai-actions";

type Draft = { subject: string; message: string; closing: string };
type Msg = { role: "user"; text: string } | { role: "assistant"; text: string; email: Draft; before: Draft };

const QUICK: [string, (label: string) => string][] = [
  ["Write it", (label) => `Write a fresh email for the “${label}” status.`],
  ["More formal", () => "Make it more formal and professional."],
  ["Friendlier", () => "Make it warmer and friendlier, still professional."],
  ["Shorter", () => "Make it shorter and to the point."],
  ["Fix grammar", () => "Correct grammar, spelling and flow without changing the meaning."],
];

const AI_OFF = "The AI assistant is not set up yet. Add the Anthropic API key in Site settings → API keys.";

// What the assistant wrote, as it goes back into the conversation for the next turn.
const asHistory = (m: Msg) =>
  m.role === "assistant" ? `${m.text}\n\nSubject: ${m.email.subject}\n\nMessage:\n${m.email.message}\n\nClosing:\n${m.email.closing}` : m.text;

/**
 * "Write with AI" (as GrowthValley's EmailAssistant), in the status email and
 * the manual email forms: HR asks in their own words and the assistant writes
 * the subject, message and closing into the form. Every answer can be undone.
 * Nothing is sent from here.
 */
export function EmailAssistant({
  status, name, position, kind = "status", value, onApply, read,
}: {
  status: string;
  name: string;
  position: string;
  kind?: "status" | "manual";
  value: Draft;
  onApply: (email: Draft) => void;
  /** for an uncontrolled form: reads the email and its context when asking */
  read?: () => { draft: Draft; status: string; name: string; position: string };
}) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Which answer is in the email now (its index in chat); null: HR's own text. Only that one can be
  // undone, so undoing never throws away a later answer (as GrowthValley).
  const [inUse, setInUse] = useState<number | null>(null);
  // The status the form shows now: an answer that arrives after HR picked another status is dropped.
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const listRef = useRef<HTMLDivElement>(null);
  const label = isApplicationStatus(status) ? applicationStatusLabel[status] : "this status";

  useEffect(() => {
    if (!open || ready !== null) return;
    hrAiReadyAction().then(setReady, () => setReady(false));
  }, [open, ready]);
  // A new status starts a new conversation.
  const [chatFor, setChatFor] = useState(status);
  if (chatFor !== status) {
    setChatFor(status);
    setChat([]);
    setError("");
    setInUse(null);
  }
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [chat, busy, error]);

  const ask = async (prompt: string) => {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    setInput("");
    const history = chat.map((m) => ({ role: m.role, content: asHistory(m) }));
    setChat((c) => [...c, { role: "user", text }]);
    const now = read?.() ?? { draft: value, status, name, position };
    const askedFor = status;
    try {
      const r = await emailAssistantAction({ prompt: text, status: now.status, kind, name: now.name, position: now.position, draft: now.draft, history });
      if (statusRef.current !== askedFor) return; // HR switched to another status meanwhile
      if (!r.ok) throw new Error(r.message);
      const email = { subject: r.subject, message: r.message, closing: r.closing };
      const before = { subject: now.draft.subject, message: now.draft.message, closing: now.draft.closing };
      onApply(email);
      // chat (from when this was asked) + the question = the index of this answer.
      setInUse(chat.length + 1);
      setChat((c) => [...c, { role: "assistant", text: r.reply, email, before }]);
    } catch (e) {
      if (statusRef.current !== askedFor) return;
      // The request stays in the box so it can be sent again.
      setChat((c) => c.slice(0, -1));
      setInput(text);
      setError(e instanceof Error ? e.message : "The AI assistant could not answer. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const undo = (i: number) => {
    const m = chat[i];
    if (m.role !== "assistant") return;
    onApply(m.before);
    setInUse(null);
  };
  const redo = (i: number) => {
    const m = chat[i];
    if (m.role !== "assistant") return;
    onApply(m.email);
    setInUse(i);
  };

  return (
    <div className="rounded-xl border border-uk-blue/30 bg-uk-surface-blue">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-uk-blue text-uk-white"><Sparkles className="h-4 w-4" /></span>
          <span>
            <span className="block text-sm font-semibold text-uk-heading">Write with AI</span>
            <span className="block text-xs text-uk-muted">Ask the assistant to write or rewrite this email. You review it before sending.</span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 text-uk-muted transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-uk-blue/20 px-4 pb-4">
          {ready === false ? (
            <p className="mt-3 rounded-lg bg-uk-surface-2 px-3 py-2 text-sm text-uk-body">{AI_OFF}</p>
          ) : (
            <>
              <div ref={listRef} className="mt-3 max-h-80 space-y-3 overflow-y-auto pr-1" aria-live="polite" data-lenis-prevent>
                {!chat.length && !busy && (
                  <p className="text-sm text-uk-muted">
                    Try “Write the {label.toLowerCase()} email”, “Mention that we will keep the resume for future openings”, or pick one below. The answer goes straight into the subject, message and closing.
                  </p>
                )}
                {chat.map((m, i) =>
                  m.role === "user" ? (
                    <div key={i} className="flex justify-end">
                      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-uk-blue px-3 py-2 text-sm text-uk-white">{m.text}</p>
                    </div>
                  ) : (
                    <div key={i} className="flex gap-2">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-uk-blue/15 text-uk-blue"><Bot className="h-4 w-4" /></span>
                      <div className="max-w-[85%] rounded-2xl rounded-tl-sm border border-uk-line bg-uk-card px-3 py-2 text-sm text-uk-body">
                        <p className="whitespace-pre-wrap">{m.text}</p>
                        <p className="mt-1.5 truncate text-xs text-uk-muted">Subject: {m.email.subject}</p>
                        <div className="mt-2 flex items-center gap-3 text-xs">
                          {inUse !== i ? (
                            <button type="button" onClick={() => redo(i)} className="inline-flex items-center gap-1 font-medium text-uk-blue hover:underline">
                              <Check className="h-3 w-3" /> Use this version
                            </button>
                          ) : (
                            <>
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><Check className="h-3 w-3" /> Put in the email</span>
                              <button type="button" onClick={() => undo(i)} className="inline-flex items-center gap-1 font-medium text-uk-body hover:underline">
                                <Undo2 className="h-3 w-3" /> Undo
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                )}
                {busy && <div className="flex items-center gap-2 text-sm text-uk-muted"><Loader2 className="h-4 w-4 animate-spin" /> Writing…</div>}
                {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {QUICK.map(([t, prompt]) => (
                  <button key={t} type="button" disabled={busy || ready === null} onClick={() => ask(prompt(label))} className="rounded-full border border-uk-line bg-uk-card px-3 py-1 text-xs font-medium text-uk-body hover:border-uk-blue/50 hover:text-uk-heading disabled:opacity-50">
                    {t}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-end gap-2">
                <label htmlFor={`ai-ask-${kind}`} className="sr-only">Ask the AI assistant</label>
                <textarea
                  id={`ai-ask-${kind}`}
                  rows={2}
                  maxLength={2000}
                  className="min-h-[2.75rem] flex-1 resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  placeholder="What should the assistant write or change?"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void ask(input);
                    }
                  }}
                  disabled={busy}
                />
                <button type="button" disabled={busy || !input.trim() || ready === null} onClick={() => ask(input)} aria-label="Send to the AI assistant" className="inline-flex h-11 items-center rounded-lg bg-uk-blue px-4 text-uk-white hover:bg-uk-blue-bright disabled:opacity-60">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-uk-muted">Enter sends, Shift+Enter starts a new line. Check the email before you send it to the applicant.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
