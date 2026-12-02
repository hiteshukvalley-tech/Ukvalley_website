"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw, Sparkles, Video } from "lucide-react";
import { speechToken } from "./client-api";
import { useDictation, useVoice } from "./use-speech";
import { input, primary, secondary } from "./ui";

// "Try a practice question" (ready screen, before Start), as on GrowthValley:
// the interviewer reads a fixed sample question aloud (in the interview
// language) and the candidate answers with the same speech-to-text as in the
// interview (or by typing). Entirely in this browser: nothing is saved or scored.

export function Practice({
  question, speechLang, provider, textMode, canStart, starting, onStart, notReadyHint,
}: {
  question: string;
  speechLang: string;
  provider: "deepgram" | "browser";
  textMode: boolean;
  canStart: boolean;
  starting: boolean;
  onStart: () => void;
  notReadyHint: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [round, setRound] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const voice = useVoice(speechLang);
  const dictation = useDictation(
    speechLang,
    (said) => {
      if (said) setText((t) => (t ? `${t.replace(/\s+$/, "")} ${said}` : said));
    },
    { provider, getToken: speechToken }
  );
  const canSpeak = dictation.available && !textMode;

  // Each round: read the question aloud, then listen (spoken interviews with speech-to-text).
  useEffect(() => {
    if (!open) return;
    let live = true;
    heading.current?.focus();
    void (async () => {
      if (!textMode) await voice.speak(question);
      if (live && canSpeak) dictation.start();
    })();
    return () => {
      live = false;
      dictation.cancel();
      voice.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, round]);

  if (!open) {
    return (
      <div className="mt-5 rounded-xl border border-uk-line bg-uk-surface-2 p-4">
        <p className="text-sm text-uk-body">
          <strong className="text-uk-heading">Optional:</strong> get used to the interview first with one practice question. Nothing is saved or scored.
        </p>
        <button type="button" className={`${secondary} mt-3 h-10`} onClick={() => setOpen(true)} data-testid="practice-open">
          <Sparkles className="h-4 w-4" /> Try a practice question
        </button>
      </div>
    );
  }

  const again = () => {
    setText("");
    setRound((n) => n + 1);
  };

  return (
    <section className="mt-5 rounded-xl border border-uk-blue/40 bg-uk-blue/5 p-4" aria-labelledby="practice-h" data-testid="practice">
      <h2 id="practice-h" ref={heading} tabIndex={-1} className="flex items-center gap-2 font-heading text-base font-semibold text-uk-heading outline-none">
        <Sparkles className="h-5 w-5 text-uk-blue" /> Practice question
      </h2>
      <p className="mt-1 rounded-lg bg-uk-card px-3 py-2 text-xs font-medium text-uk-body" role="note">
        This is only practice — nothing is saved or scored.
      </p>
      <p className="mt-3 text-lg font-medium leading-relaxed text-uk-heading" lang={speechLang}>{question}</p>
      <div className="mt-2 flex flex-wrap gap-3 text-xs">
        <button type="button" className="inline-flex items-center gap-1 font-medium text-uk-muted underline hover:text-uk-heading" onClick={() => void voice.speak(question, true)}>
          <RotateCcw className="h-3.5 w-3.5" /> Hear again
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="practice-answer" className="text-sm font-semibold text-uk-heading">Your practice answer</label>
        {canSpeak && (
          <button
            type="button"
            aria-pressed={dictation.listening}
            onClick={() => {
              if (dictation.listening) dictation.stop();
              else {
                voice.stop();
                dictation.start();
              }
            }}
            className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors ${dictation.listening ? "bg-red-600 text-white hover:bg-red-700" : "bg-uk-heading text-uk-card hover:opacity-90"}`}
          >
            <span className={`h-2.5 w-2.5 rounded-full ${dictation.listening ? "animate-pulse bg-white" : "bg-red-500"}`} aria-hidden />
            {dictation.listening ? "Stop speaking" : text ? "Speak more" : "Start speaking"}
          </button>
        )}
      </div>
      <textarea
        id="practice-answer"
        rows={3}
        maxLength={2000}
        className={`${input} mt-2 text-base`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={canSpeak ? "Answer out loud; your words appear here. You can also type." : "Type your practice answer here."}
        aria-describedby="practice-help"
      />
      {dictation.listening && (
        <p className="mt-1 min-h-5 text-sm italic text-uk-muted" aria-live="polite" data-testid="practice-live">
          {dictation.interim || "Listening…"}
        </p>
      )}
      {dictation.error && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400" role="status">{dictation.error}</p>}
      <p id="practice-help" className="mt-2 text-xs text-uk-muted">
        {canSpeak ? "Check that your words appear correctly. In the interview you can correct them before you submit." : "In the interview you type each answer the same way."}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={`${secondary} h-10`} onClick={again}>
          <RotateCcw className="h-4 w-4" /> Try again
        </button>
        <button
          type="button"
          className={`${primary} h-10`}
          disabled={!canStart || starting}
          onClick={() => {
            dictation.cancel();
            voice.stop();
            onStart();
          }}
        >
          {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} I&apos;m ready — start the interview
        </button>
      </div>
      {!canStart && <p className="mt-2 text-xs text-uk-muted">{notReadyHint}</p>}
    </section>
  );
}
