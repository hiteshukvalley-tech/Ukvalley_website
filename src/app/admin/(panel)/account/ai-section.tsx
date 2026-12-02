"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleAlert, CircleCheck, CircleX, Loader2, Lock, Pencil, Plus, Save, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/admin/password-input";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { AI_KEY_LABEL_MAX, afterRemoveText, aiKeyFormErrors, type AiKeyView, type AiStatus } from "@/lib/ai-keys-shared";
import {
  activateAiKeyAction, addAiKeyAction, editAiKeyAction, removeAiKeyAction, saveAiOptionsAction, testSavedAiKeyAction,
  testTypedAiKeyAction, type AiResult,
} from "./ai-actions";

// Settings → AI assistant (GrowthValley's AccountSettings → AiSection): several
// saved Claude API keys, the one "In use", model and automatic fallback.

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "";

const btn =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const primary =
  "btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60";

function Status({ k }: { k: AiKeyView }) {
  if (!k.lastTest) return <p className="mt-1 text-xs text-uk-muted">Not tested yet.</p>;
  return (
    <p className={`mt-1 flex items-start gap-1 text-xs ${k.lastTest.ok ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>
      {k.lastTest.ok ? <CircleCheck className="mt-0.5 h-3 w-3 shrink-0" /> : <CircleX className="mt-0.5 h-3 w-3 shrink-0" />}
      <span className="min-w-0 break-words">
        {k.lastTest.ok ? "Worked" : "Test failed"} {when(k.lastTest.at)}
        {!k.lastTest.ok && k.lastTest.message ? `: ${k.lastTest.message}` : ""}
      </span>
    </p>
  );
}

/** Add a new key, or edit one (`item`: a new name and / or a replacement key). */
function KeyForm({ ai, item, onDone, onCancel }: { ai: AiStatus; item?: AiKeyView; onDone: () => void; onCancel: () => void }) {
  const first = !ai.keys.length;
  const [label, setLabel] = useState(item ? item.label : first ? "Main key" : "");
  const [apiKey, setApiKey] = useState("");
  const [activate, setActivate] = useState(first);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "test">("");
  const idp = `ai-key-${item ? item.id : "new"}`;

  const check = (forTest: boolean) => {
    const e = aiKeyFormErrors({ label, apiKey }, { editing: !!item, forTest });
    setErrors(e);
    if (Object.keys(e).length) toast.error("Please fix the highlighted fields.");
    return !Object.keys(e).length;
  };

  const run = async (kind: "save" | "test", fn: () => Promise<AiResult>) => {
    setBusy(kind);
    try {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        if (kind === "save") {
          setFailed("");
          onDone();
        }
      } else {
        setErrors(r.errors ?? {});
        if (kind === "save" && r.canSaveAnyway) setFailed(r.message);
        toast.error(r.message);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const save = (saveAnyway = false) => {
    if (!check(false)) return;
    void run("save", () =>
      item
        ? editAiKeyAction(item.id, { label, ...(apiKey ? { apiKey } : {}), saveAnyway })
        : addAiKeyAction({ label, apiKey, activate, saveAnyway })
    );
  };

  return (
    <form
      noValidate
      className="mt-3 space-y-4 rounded-xl border border-uk-line bg-uk-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      <h4 className="text-sm font-semibold text-uk-heading">{item ? `Edit “${item.label}”` : "Add a new key"}</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idp}-label`} className="text-uk-heading">
            Name<span className="-ml-1 text-destructive" aria-hidden>*</span>
          </Label>
          <Input
            id={`${idp}-label`} value={label} maxLength={AI_KEY_LABEL_MAX} placeholder="e.g. Main key, Backup key" className="h-10"
            onChange={(e) => { setLabel(e.target.value); setErrors((x) => ({ ...x, label: "" })); }}
            aria-invalid={!!errors.label} aria-describedby={`${idp}-label-help`}
          />
          <p id={`${idp}-label-help`} className={`text-xs ${errors.label ? "font-medium text-destructive" : "text-uk-muted"}`}>{errors.label || "Only for you, to tell the keys apart."}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idp}-key`} className="text-uk-heading">
            {item ? "New API key (optional)" : "API key"}
            {!item && <span className="-ml-1 text-destructive" aria-hidden>*</span>}
          </Label>
          <PasswordInput
            id={`${idp}-key`} value={apiKey} autoComplete="off" spellCheck={false} maxLength={320}
            placeholder={item ? `${item.hint} saved — leave blank to keep it` : "sk-ant-api03-…"}
            onChange={(e) => { setApiKey(e.target.value.trim()); setErrors((x) => ({ ...x, apiKey: "" })); setFailed(""); }}
            aria-invalid={!!errors.apiKey} aria-describedby={`${idp}-key-help`}
          />
          <p id={`${idp}-key-help`} className={`text-xs ${errors.apiKey ? "font-medium text-destructive" : "text-uk-muted"}`}>
            {errors.apiKey || (item ? "Paste a key only to replace the saved one." : "Starts with sk-ant-. Create it at console.anthropic.com → API keys.")}
          </p>
        </div>
      </div>
      {!item && !first && (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
          <span>
            <span className="font-medium text-uk-heading">Use it straight away</span>
            <span className="block text-xs text-uk-muted">Otherwise it is kept as a spare (and for automatic fallback).</span>
          </span>
        </label>
      )}
      {failed && apiKey && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          {failed}
          <button type="button" className="ml-2 font-semibold underline" disabled={!!busy} onClick={() => save(true)}>
            Save anyway
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={!!busy || !apiKey} onClick={() => check(true) && void run("test", () => testTypedAiKeyAction(apiKey))}>
            {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} {busy === "test" ? "Testing…" : "Test key"}
          </button>
          <button type="button" className={btn} disabled={!!busy} onClick={onCancel}>Cancel</button>
        </div>
        <button type="submit" className={primary} disabled={!!busy}>
          {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {busy === "save" ? (apiKey ? "Checking and saving…" : "Saving…") : "Save"}
        </button>
      </div>
      <p className="text-xs text-uk-muted">A new key is checked with Claude before it is saved, stored encrypted, and never shown again.</p>
    </form>
  );
}

/** The models offered (as GrowthValley's settings). */
const AI_MODELS: [string, string][] = [
  ["claude-opus-5-5", "Claude Opus 5.5 (best quality, recommended)"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5 (faster, lower cost)"],
  ["claude-haiku-5-5", "Claude Haiku 5.5 (fastest, lowest cost)"],
];

export function AiSection({ ai, canEdit }: { ai: AiStatus; canEdit: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<string | null>(null); // null, "add" or the id of the key being edited
  const [busy, setBusy] = useState<{ id: string; action: string } | null>(null);
  const [, startRefresh] = useTransition();
  const [model, setModel] = useState(ai.model);
  const [fallback, setFallback] = useState(ai.autoFallback);
  const [modelError, setModelError] = useState("");

  const reload = () => startRefresh(() => router.refresh());
  const act = async (id: string, action: string, fn: () => Promise<AiResult>) => {
    setBusy({ id, action });
    try {
      const r = await fn();
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      if (id === "options") setModelError(r.ok ? "" : (r.errors?.model ?? ""));
      reload();
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  };
  const remove = async (k: AiKeyView) => {
    if (!(await confirmDialog(`Remove “${k.label}”? The key is deleted from the panel.${afterRemoveText(ai.keys, k.id, ai.envKey)}`))) return;
    void act(k.id, "remove", () => removeAiKeyAction(k.id));
  };
  const done = () => {
    setMode(null);
    reload();
  };

  const using = ai.keys.find((k) => k.active);
  const headline = !ai.configured
    ? "The AI assistant is off: no Claude API key yet."
    : using && !using.unreadable
      ? `The AI assistant is on, using “${using.label}”.`
      : ai.source === "env"
        ? "The AI assistant is on (key from the server settings, .env)."
        : "The AI assistant is on.";
  const optionsChanged = model.trim() !== ai.model || fallback !== ai.autoFallback;
  const full = ai.keys.length >= ai.maxKeys;

  return (
    <section id="ai" className="mt-12 scroll-mt-24 space-y-6 border-t border-uk-line pt-10">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-xl font-semibold text-uk-heading">
          <Sparkles className="h-5 w-5 text-uk-blue" /> AI assistant
        </h2>
        <p className="mt-1 text-sm text-uk-muted">
          The Claude API keys behind <strong>Fill details with AI</strong> (new job openings), <strong>Write with AI</strong> (applicant emails) and AI interviews.
          They are shared by the admin and HR panels; the key marked “In use” is used.
        </p>
      </div>

      <div className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${ai.configured ? "border-emerald-500/30 bg-emerald-500/10" : "border-amber-500/30 bg-amber-500/10"}`}>
        {ai.configured ? <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}
        <div className="min-w-0 space-y-1">
          <p className="break-words font-semibold text-uk-heading">{headline}</p>
          {ai.configured && (
            <p className="text-uk-body">
              {using ? `Key ${using.hint} · ` : ""}{ai.model} · automatic fallback {ai.autoFallback ? "on" : "off"}
            </p>
          )}
          {ai.mockMode && <p className="text-amber-800 dark:text-amber-300">AI mode is “Test mode” (Connected services → Claude): Claude isn&apos;t called.</p>}
          {using?.unreadable && <p className="text-amber-800 dark:text-amber-300">The key in use can&apos;t be read any more (the server&apos;s secret key changed). Edit it and paste the key again.</p>}
        </div>
      </div>

      <section className="rounded-2xl border border-uk-line bg-uk-card p-6">
        <h3 className="font-heading text-lg font-semibold text-uk-heading">Saved keys</h3>
        <p className="mt-1 text-sm text-uk-muted">
          Keep a backup key here (for example from another Claude account) so the AI keeps working when a key runs out of credit. Up to {ai.maxKeys} keys.
        </p>
        {ai.keys.length > 0 ? (
          <ul className="mt-3 divide-y divide-uk-line">
            {ai.keys.map((k) => {
              const b = busy?.id === k.id ? busy.action : "";
              return (
                <li key={k.id} className="py-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-uk-heading">
                        <span className="min-w-0 break-words">{k.label}</span>
                        {k.active && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            <Check className="h-3 w-3" /> In use
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 break-all text-xs text-uk-muted">
                        Key {k.hint} · added {when(k.createdAt)}{k.createdBy ? ` by ${k.createdBy}` : ""}
                      </p>
                      {k.unreadable && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">This key can&apos;t be read any more (the server&apos;s secret key changed). Edit it and paste the key again.</p>}
                      <Status k={k} />
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        {!k.active && (
                          <button type="button" className={btn} disabled={!!busy} onClick={() => void act(k.id, "activate", () => activateAiKeyAction(k.id))}>
                            {b === "activate" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Use this
                          </button>
                        )}
                        <button type="button" className={btn} disabled={!!busy} onClick={() => void act(k.id, "test", () => testSavedAiKeyAction(k.id))}>
                          {b === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} Test
                        </button>
                        <button type="button" className={btn} disabled={!!busy} onClick={() => setMode(mode === k.id ? null : k.id)}>
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button type="button" className={`${btn} text-destructive`} disabled={!!busy} onClick={() => void remove(k)}>
                          {b === "remove" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Remove
                        </button>
                      </div>
                    )}
                  </div>
                  {mode === k.id && <KeyForm key={`${k.id}-${k.updatedAt}`} ai={ai} item={k} onDone={done} onCancel={() => setMode(null)} />}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-uk-muted">{ai.envKey ? "No keys saved here: the key in the server settings (.env) is used." : "No keys saved yet."}</p>
        )}
        {ai.keys.length > 0 && ai.envKey && <p className="mt-2 text-xs text-uk-muted">The key in the server settings (.env) is the last fallback.</p>}
        {canEdit &&
          (mode === "add" ? (
            <KeyForm ai={ai} onDone={done} onCancel={() => setMode(null)} />
          ) : (
            <div className="mt-3">
              <button type="button" className={btn} disabled={full || !!busy} onClick={() => setMode("add")}>
                <Plus className="h-4 w-4" /> Add new key
              </button>
              {full && <p className="mt-1 text-xs text-uk-muted">At most {ai.maxKeys} keys. Remove one you no longer need first.</p>}
            </div>
          ))}
      </section>

      {canEdit ? (
        <form
          noValidate
          className="space-y-6"
          onSubmit={(e) => {
            e.preventDefault();
            void act("options", "save", () => saveAiOptionsAction({ model, autoFallback: fallback }));
          }}
        >
          <section className="rounded-2xl border border-uk-line bg-uk-card p-6">
            <h3 className="font-heading text-lg font-semibold text-uk-heading">Model and fallback</h3>
            <p className="mt-1 text-sm text-uk-muted">These apply to every key.</p>
            <div className="mt-5 grid gap-5">
              <div className="space-y-2">
                <Label htmlFor="ai-model" className="text-uk-heading">Model</Label>
                {/* GrowthValley's model picker; a model ID saved earlier that is not in the list stays selectable. */}
                <select
                  id="ai-model" value={model || AI_MODELS[0][0]} className="h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body"
                  onChange={(e) => { setModel(e.target.value); setModelError(""); }} aria-invalid={!!modelError} aria-describedby="ai-model-help"
                >
                  {AI_MODELS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  {model && !AI_MODELS.some(([id]) => id === model) && <option value={model}>{model}</option>}
                </select>
                <p id="ai-model-help" className={`text-xs ${modelError ? "font-medium text-destructive" : "text-uk-muted"}`}>
                  {modelError || "Opus writes the best job posts, emails and interviews. Sonnet and Haiku answer faster and cost less. A new model is checked with the key in use."}
                </p>
              </div>
              <label htmlFor="ai-fallback" className="flex items-start gap-3">
                <input id="ai-fallback" type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={fallback} onChange={(e) => setFallback(e.target.checked)} />
                <span className="text-sm">
                  <span className="font-medium text-uk-heading">Automatic fallback</span>
                  <span className="block text-xs text-uk-muted">
                    When the key in use is refused, has no credit or hits its rate limit, the same request is tried once with each other saved key.
                    The key in use does not change by itself: the problem is shown on the key here.
                  </span>
                </span>
              </label>
            </div>
          </section>
          <div className="flex justify-end">
            <button type="submit" disabled={!!busy || !optionsChanged} className={primary}>
              {busy?.id === "options" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {busy?.id === "options" ? "Saving…" : "Save AI settings"}
            </button>
          </div>
        </form>
      ) : (
        <p className="flex items-center gap-2 rounded-lg bg-uk-surface-2 px-4 py-3 text-sm text-uk-body">
          <Lock className="h-4 w-4" /> Only admins can change the AI keys.
        </p>
      )}
    </section>
  );
}
