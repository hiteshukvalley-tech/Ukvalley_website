"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ListPlus, Plus, RotateCcw, Trash2, Volume2, Loader2, X } from "lucide-react";
import { DEADLINE_REMINDERS_MAX, WEIGHT_ROWS_MAX, WEIGHT_ROW_LABEL_MAX, assignRowKeys, parseMustAsk, type WeightRow } from "@/lib/ai-interview/types";

// Pieces of the settings form copied from GrowthValley's settings page:
// HR's own questions with a section picker, the editable "Interview sections" / "Scoring" rows,
// the reminder times, the company time zone with "Now there", "Original text" for an email
// template, and "Hear a sample" of the AI voice.

export const HR_QUESTIONS_MAX = 10;
const input = "block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring";
// For boxes in a row (no full width, so a set width wins).
const inline = "rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring";
const ghost = "inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";

/** A row in the editor: `key` is empty for a row HR added (the key is made from its name). */
export type EditRow = { key: string; label: string; weight: number };

/** The rows with their final keys (the same rule the server uses), for the saved JSON and the HR questions. */
export const keyedRows = (rows: readonly EditRow[]): WeightRow[] => {
  const keys = assignRowKeys(rows.map((r) => ({ key: r.key, label: r.label.trim() || "row" })));
  return rows.map((r, i) => ({ key: keys[i], label: r.label.trim(), weight: Number(r.weight) || 0 }));
};

/**
 * GrowthValley's WeightsEditor: a name and a weight (%) per row, Remove, "Add row" (up to 10) and
 * "Total N%". Sent to the server as JSON in a hidden field (`sectionRows` / `criteriaRows`).
 */
export function WeightRowsEditor({ name, title, hint, rows, onChange, error, idPrefix }: { name: "sectionRows" | "criteriaRows"; title: string; hint?: string; rows: EditRow[]; onChange: (rows: EditRow[]) => void; error?: string; idPrefix: string }) {
  const total = rows.reduce((n, r) => n + (Number(r.weight) || 0), 0);
  const update = (i: number, patch: Partial<EditRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <input type="hidden" name={name} value={JSON.stringify(keyedRows(rows))} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-uk-heading">{title}</h3>
        <span className={`text-xs font-semibold ${total === 100 ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>Total {total}%{total !== 100 && " (must be 100%)"}</span>
      </div>
      {hint && <p className="mt-0.5 text-xs text-uk-muted">{hint}</p>}
      <ul className="mt-2 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            <label className="sr-only" htmlFor={`${idPrefix}-label-${i}`}>Name</label>
            <input id={`${idPrefix}-label-${i}`} className={`${inline} min-w-0 flex-1`} maxLength={WEIGHT_ROW_LABEL_MAX} value={r.label} onChange={(e) => update(i, { label: e.target.value })} />
            <label className="sr-only" htmlFor={`${idPrefix}-weight-${i}`}>Weight (%)</label>
            <input id={`${idPrefix}-weight-${i}`} type="number" min={0} max={100} className={`${inline} w-20 shrink-0`} value={r.weight} onChange={(e) => update(i, { weight: e.target.value === "" ? 0 : Number(e.target.value) })} />
            <span className="text-sm text-uk-muted">%</span>
            <button type="button" className={ghost} aria-label={`Remove ${r.label || "row"}`} disabled={rows.length <= 1} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {rows.length < WEIGHT_ROWS_MAX && (
        <button type="button" className={`${ghost} mt-2`} onClick={() => onChange([...rows, { key: "", label: "", weight: 0 }])}>
          <Plus className="h-3.5 w-3.5" /> Add row
        </button>
      )}
      {error && <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>}
    </div>
  );
}

/**
 * GrowthValley's RemindersEditor (the hours part): one box per reminder, "h before", Remove and
 * "Add a reminder" (up to 5). Sent as "24, 1" in `reminderHoursBeforeDeadline`, as the server reads it.
 */
export function ReminderHoursEditor({ initial, error, onEdit }: { initial: number[]; error?: string; onEdit?: () => void }) {
  const [hours, setHours] = useState<(number | "")[]>(initial);
  const set = (next: (number | "")[]) => {
    setHours(next);
    onEdit?.();
  };
  return (
    <fieldset>
      <legend className="text-sm font-medium text-uk-heading">Reminder emails before the deadline</legend>
      <p className="mt-0.5 text-xs text-uk-muted">Hours before the deadline (1–168), up to {DEADLINE_REMINDERS_MAX}; each is sent once to candidates who have not finished. None: no reminders.</p>
      <input type="hidden" name="reminderHoursBeforeDeadline" value={hours.filter((h) => h !== "").join(", ")} />
      <ul className="mt-2 flex flex-wrap gap-2">
        {hours.map((h, i) => (
          <li key={i} className="flex items-center gap-1 rounded-lg border border-uk-line py-1 pl-2 pr-1">
            <label className="sr-only" htmlFor={`rem-h-${i}`}>Reminder {i + 1}: hours before the deadline</label>
            <input id={`rem-h-${i}`} type="number" min={1} max={168} step={1} className={`${inline} h-8 w-20 px-2`} value={h} onChange={(e) => set(hours.map((x, j) => (j === i ? (e.target.value === "" ? "" : Number(e.target.value)) : x)))} />
            <span className="text-xs text-uk-muted">h before</span>
            <button type="button" className={ghost} aria-label={`Remove reminder ${i + 1}`} onClick={() => set(hours.filter((_, j) => j !== i))}>
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
        {hours.length < DEADLINE_REMINDERS_MAX && (
          <li>
            <button type="button" className={`${ghost} h-10`} onClick={() => set([...hours, hours.length ? "" : 24])}>
              <Plus className="h-3.5 w-3.5" /> Add a reminder
            </button>
          </li>
        )}
      </ul>
      {hours.length === 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">No reminders are sent before the deadline.</p>}
      {error && <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>}
    </fieldset>
  );
}

/**
 * HR's own questions (up to 10), each with its section (one of the "Interview sections" rows). Saved
 * as the must-ask lines ("section: question") in a hidden field, so the server reads them as before.
 */
export function HrQuestionsEditor({ initial, sections, error, onEdit }: { initial: string[]; sections: WeightRow[]; error?: string; onEdit?: () => void }) {
  const [rows, setRows0] = useState(() => parseMustAsk(initial, sections.map((s) => s.key)).map((q) => ({ section: q.section as string, text: q.text })));
  const setRows = (f: (r: { section: string; text: string }[]) => { section: string; text: string }[]) => {
    setRows0(f);
    onEdit?.();
  };
  const used = sections.filter((s) => s.weight > 0 && s.label);
  const nameOf = (k: string) => sections.find((s) => s.key === k)?.label || k.replace(/_/g, " ");
  const update = (i: number, patch: Partial<{ section: string; text: string }>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const value = rows.filter((r) => r.text.trim()).map((r) => `${r.section}: ${r.text.trim().replace(/\s+/g, " ")}`).join("\n");
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-uk-heading">HR&apos;s own questions</h3>
        <span className="text-xs text-uk-muted">{rows.length} of {HR_QUESTIONS_MAX}</span>
      </div>
      <p className="mt-0.5 text-xs text-uk-muted">Asked word for word in their section and counted in the number of questions; the AI writes the rest around them. Interviews already sent keep their questions.</p>
      <textarea name="mustAskQuestions" value={value} readOnly hidden aria-hidden />
      {rows.length === 0 && <p className="mt-2 text-sm text-uk-muted">None yet.</p>}
      <ul className="mt-2 space-y-3">
        {rows.map((r, i) => (
          <li key={i} className="grid gap-2 rounded-lg border border-uk-line p-3 sm:grid-cols-[1fr_14rem_auto] sm:items-start">
            <div>
              <label className="sr-only" htmlFor={`hrq-q-${i}`}>Question {i + 1}</label>
              <textarea id={`hrq-q-${i}`} rows={2} maxLength={300} className={input} placeholder="e.g. Why do you want to work at Ukvalley?" value={r.text} onChange={(e) => update(i, { text: e.target.value })} />
              <span className="mt-0.5 block text-right text-[11px] text-uk-muted">{r.text.length}/300</span>
            </div>
            <div>
              <label className="sr-only" htmlFor={`hrq-s-${i}`}>Section of question {i + 1}</label>
              <select id={`hrq-s-${i}`} className={input} value={r.section} onChange={(e) => update(i, { section: e.target.value })}>
                {!used.some((s) => s.key === r.section) && <option value={r.section}>{nameOf(r.section)} (not in the sections)</option>}
                {used.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </div>
            <button type="button" className={`${ghost} justify-self-end`} aria-label={`Remove question ${i + 1}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></button>
          </li>
        ))}
      </ul>
      {rows.length < HR_QUESTIONS_MAX && used.length > 0 && (
        <button type="button" className={`${ghost} mt-2`} onClick={() => setRows((x) => [...x, { text: "", section: used.some((s) => s.key === "job_specific") ? "job_specific" : used[0].key }])}>
          <ListPlus className="h-3.5 w-3.5" /> Add a question
        </button>
      )}
      {error && <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>}
    </div>
  );
}

const zoneNow = (z: string) => {
  try {
    return new Date().toLocaleString("en-GB", { timeZone: z, weekday: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  } catch {
    return "";
  }
};

/** Company time zone (IANA) with "Now there: …". */
export function TimeZoneField({ value, error }: { value: string; error?: string }) {
  const [tz, setTz] = useState(value);
  const zones = useMemo(() => {
    let list: string[] = [];
    try {
      list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
    } catch {
      // An older browser: type the name.
    }
    return [...new Set(["Asia/Kolkata", "UTC", ...list])];
  }, []);
  const now = tz.trim() ? zoneNow(tz.trim()) : "";
  return (
    <div>
      <label htmlFor="d-timezone" className="block text-sm font-medium text-uk-heading">Company time zone</label>
      <input id="d-timezone" name="timeZone" list="tz-list" autoComplete="off" spellCheck={false} value={tz} onChange={(e) => setTz(e.target.value)} placeholder="Type to search, e.g. Asia/Kolkata" aria-invalid={!now || !!error || undefined} aria-describedby="d-timezone-help" className={`${input} mt-1`} />
      <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
      <p id="d-timezone-help" className={`mt-1 text-xs ${now ? "text-uk-muted" : "text-destructive"}`} data-testid="tz-help">
        {now ? `Now there: ${now}` : "Not a known time zone: choose one from the list (e.g. Asia/Kolkata, Europe/London, UTC)."}
      </p>
      {error && <span role="alert" className="mt-1 block text-xs text-destructive">{error}</span>}
    </div>
  );
}

/** Puts a template's built-in subject and message back into the form (saved with "Save settings"). */
export function OriginalText({ subjectName, bodyName, subject, body }: { subjectName: string; bodyName: string; subject: string; body: string }) {
  const reset = (e: MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    const s = form?.elements.namedItem(subjectName);
    const b = form?.elements.namedItem(bodyName);
    if (s instanceof HTMLInputElement) s.value = subject;
    if (b instanceof HTMLTextAreaElement) b.value = body;
  };
  return (
    <button type="button" onClick={reset} className={ghost}><RotateCcw className="h-3.5 w-3.5" /> Original text</button>
  );
}

/** The Deepgram voices offered (GrowthValley's VoicePreview list). */
export const VOICES: [string, string][] = [
  ["aura-2-thalia-en", "Thalia (female, clear, default)"],
  ["aura-2-andromeda-en", "Andromeda (female, warm)"],
  ["aura-2-helena-en", "Helena (female, friendly)"],
  ["aura-2-asteria-en", "Asteria (female, calm)"],
  ["aura-2-luna-en", "Luna (female, soft)"],
  ["aura-2-apollo-en", "Apollo (male, confident)"],
  ["aura-2-arcas-en", "Arcas (male, natural)"],
  ["aura-2-orion-en", "Orion (male, calm)"],
  ["aura-2-hermes-en", "Hermes (male, expressive)"],
];

/** "Hear a sample" of the AI interviewer's voice (Deepgram), from /admin/ai-interviews/settings/voice-sample. */
export function VoiceSample({ model = "", lang }: { model?: string; lang?: "hi" | "en" }) {
  const [state, setState] = useState<"" | "loading" | "playing" | "error">("");
  const [message, setMessage] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audioRef.current?.pause(), []);
  const play = async () => {
    audioRef.current?.pause();
    setState("loading");
    try {
      const q = new URLSearchParams();
      if (model && model !== "off") q.set("model", model);
      if (lang) q.set("lang", lang);
      const res = await fetch(`/admin/ai-interviews/settings/voice-sample${q.size ? `?${q}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error((await res.text()) || "The sample could not be played.");
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setState("");
      };
      await audio.play();
      setState("playing");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "");
      setState("error");
    }
  };
  const stop = () => {
    audioRef.current?.pause();
    setState("");
  };
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <button type="button" onClick={state === "playing" ? stop : play} disabled={state === "loading" || model === "off"} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-50">
        {state === "loading" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />} {state === "playing" ? "Stop" : "Hear a sample"}
      </button>
      {state === "error" && <span role="alert" className="text-xs text-destructive">{message || "The sample could not be played. Check the Deepgram key."}</span>}
    </span>
  );
}

/** Settings → the AI interviewer's voice per language (stored in the AI settings; the server's variables are the fallback). */
export function VoiceFields({ voiceModel, voiceModelHi, error }: { voiceModel: string; voiceModelHi: string; error?: Record<string, string> }) {
  const [en, setEn] = useState(voiceModel);
  const [hi, setHi] = useState(voiceModelHi);
  const known = VOICES.some(([v]) => v === en) || en === "" || en === "off";
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="d-voice" className="block text-sm font-medium text-uk-heading">AI interviewer voice (English and Hinglish)</label>
        <select id="d-voice" name="voiceModel" value={en} onChange={(e) => setEn(e.target.value)} className={`${input} mt-1`}>
          <option value="">Server default (DEEPGRAM_VOICE_MODEL, else Thalia)</option>
          {VOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          {!known && <option value={en}>{en}</option>}
          <option value="off">Off: the browser&apos;s voice (not in the recording)</option>
        </select>
        <VoiceSample model={en} lang="en" />
        {error?.voiceModel && <span role="alert" className="mt-1 block text-xs text-destructive">{error.voiceModel}</span>}
      </div>
      <div>
        <label htmlFor="d-voice-hi" className="block text-sm font-medium text-uk-heading">AI interviewer voice (Hindi)</label>
        <input id="d-voice-hi" name="voiceModelHi" value={hi} onChange={(e) => setHi(e.target.value)} placeholder="Empty: the browser's Hindi voice" autoComplete="off" spellCheck={false} className={`${input} mt-1`} />
        <span className="mt-1 block text-xs text-uk-muted">A Deepgram voice name, if your Deepgram plan has a Hindi voice. Empty: DEEPGRAM_VOICE_MODEL_HI, else the browser&apos;s voice (not in the recording).</span>
        {hi.trim() && <VoiceSample model={hi.trim()} lang="hi" />}
        {error?.voiceModelHi && <span role="alert" className="mt-1 block text-xs text-destructive">{error.voiceModelHi}</span>}
      </div>
    </div>
  );
}
