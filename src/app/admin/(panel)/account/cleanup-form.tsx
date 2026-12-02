"use client";

import { useState } from "react";
import { Check, CircleAlert, Eye, FileText, Info, Loader2, Play, Plus, Save, Trash2, Video } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { formatBytes } from "@/lib/storage-shared";
import {
  DAY_PRESETS, WHAT_OPTIONS, ruleSummary,
  type CleanupPreview, type CleanupRule, type CleanupView, type CleanupWhat,
} from "@/lib/file-cleanup-shared";
import { previewCleanupAction, runCleanupAction, saveCleanupAction } from "./cleanup-actions";

// Settings → Automatic file clean-up (GrowthValley's FileCleanupSettings), in Ukvalley's colours:
// rules such as "Rejected → delete the resume and the AI interview recordings 7 days later". HR
// chooses what is deleted, for which application statuses and after how many days (counted from when
// the application got that status). Only the files are deleted: the application, notes, emails,
// transcript, scores and report stay. OFF until HR switches it on and saves.

type FormRule = Omit<CleanupRule, "days"> & { days: number | "" };
const WHAT_ICON: Record<CleanupWhat, typeof Trash2> = { both: Trash2, resumes: FileText, recordings: Video };
const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");
const blank = (): FormRule => ({ id: "", enabled: true, what: "both", statuses: ["rejected"], days: 30 });
const btn =
  "inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const primary =
  "btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60";

/** An on/off switch (a real checkbox underneath, so keyboards and screen readers work). */
function Switch({ id, checked, onChange, disabled, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <label htmlFor={id} className={`inline-flex items-center ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
      <input id={id} type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} aria-label={label} />
      <span className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-uk-blue peer-focus-visible:ring-offset-2 ${checked ? "bg-uk-blue" : "bg-uk-surface-3"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
    </label>
  );
}

function RuleCard({
  rule, index, view, errors, preview, onChange, onRemove, disabled,
}: {
  rule: FormRule; index: number; view: CleanupView; errors: Record<string, string>; preview?: CleanupPreview["rules"][number];
  onChange: (r: FormRule) => void; onRemove: () => void; disabled: boolean;
}) {
  const set = (patch: Partial<FormRule>) => onChange({ ...rule, ...patch });
  const toggle = (key: CleanupRule["statuses"][number]) => set({ statuses: rule.statuses.includes(key) ? rule.statuses.filter((s) => s !== key) : [...rule.statuses, key] });
  const err = (f: string) => errors[`rules.${index}.${f}`];
  const { limits } = view;
  const summary = ruleSummary(rule);
  const daysOk = typeof rule.days === "number" && Number.isInteger(rule.days) && rule.days >= limits.minDays && rule.days <= limits.maxDays;
  return (
    <div className={`overflow-hidden rounded-2xl border border-uk-line ${rule.enabled ? "bg-uk-card" : "bg-uk-surface-2"}`} data-testid="cleanup-rule">
      <div className="flex flex-col gap-3 border-b border-uk-line px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-uk-heading">
            Rule {index + 1}
            {!rule.enabled && <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-medium text-uk-muted">Paused</span>}
          </p>
          <p className="mt-0.5 text-sm text-uk-body" data-testid="cleanup-summary">
            {summary ?? <span className="text-amber-700 dark:text-amber-300">Choose at least one status and the number of days ({limits.minDays}–{limits.maxDays}).</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Switch id={`cleanup-rule-on-${index}`} checked={rule.enabled} onChange={(v) => set({ enabled: v })} disabled={disabled} label={`Rule ${index + 1} active`} />
          <span className="w-12 text-xs font-medium text-uk-body">{rule.enabled ? "Active" : "Paused"}</span>
          <button type="button" className="rounded-lg p-2 text-uk-muted hover:bg-destructive/10 hover:text-destructive" onClick={onRemove} disabled={disabled} aria-label={`Remove rule ${index + 1}`} title="Remove rule">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="space-y-5 px-4 py-4 sm:px-5">
        <div className="grid gap-5 2xl:grid-cols-2">
          <fieldset>
            <legend className="mb-2 block text-sm font-medium text-uk-heading">What to delete</legend>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {WHAT_OPTIONS.map((w) => {
                const on = rule.what === w.key;
                const Icon = WHAT_ICON[w.key];
                return (
                  <label
                    key={w.key}
                    className={`flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-3 py-2 text-center text-sm font-medium transition-colors ${on ? "border-uk-blue bg-uk-blue/15 text-uk-heading ring-1 ring-uk-blue" : "border-uk-line text-uk-body hover:border-uk-blue/50"}`}
                  >
                    <input type="radio" name={`cleanup-what-${index}`} className="sr-only" checked={on} onChange={() => set({ what: w.key })} disabled={disabled} />
                    <Icon className="h-4 w-4" /> {w.short}
                  </label>
                );
              })}
            </div>
            {err("what") && <p role="alert" className="mt-1 text-xs text-destructive">{err("what")}</p>}
          </fieldset>

          <div>
            <label htmlFor={`cleanup-days-${index}`} className="mb-2 block text-sm font-medium text-uk-heading">Delete after</label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <input
                  id={`cleanup-days-${index}`}
                  type="number"
                  inputMode="numeric"
                  className={`h-10 w-24 rounded-lg border bg-uk-card px-3 pr-11 text-sm text-uk-heading ${err("days") || (rule.days !== "" && !daysOk) ? "border-destructive" : "border-uk-line"}`}
                  min={limits.minDays}
                  max={limits.maxDays}
                  value={rule.days}
                  onChange={(e) => set({ days: e.target.value === "" ? "" : Number(e.target.value) })}
                  disabled={disabled}
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-uk-muted">days</span>
              </div>
              {DAY_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${rule.days === d ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:border-uk-blue/50"}`}
                  onClick={() => set({ days: d })}
                  disabled={disabled}
                  aria-label={`${d} days`}
                >
                  {d}
                </button>
              ))}
            </div>
            {err("days") ? (
              <p role="alert" className="mt-1 text-xs text-destructive">{err("days")}</p>
            ) : (
              <p className="mt-1 text-xs text-uk-muted">Counted from the day the application got the status. If the status changes before then, nothing is deleted.</p>
            )}
          </div>
        </div>

        <fieldset>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <legend className="text-sm font-medium text-uk-heading">
              When the application status is <span className="font-normal text-uk-muted">({rule.statuses.length} chosen)</span>
            </legend>
            {rule.statuses.length > 0 && (
              <button type="button" className="text-xs font-medium text-uk-muted underline hover:text-uk-heading" onClick={() => set({ statuses: [] })} disabled={disabled}>
                Clear all
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {view.statuses.map((s) => {
              const on = rule.statuses.includes(s.key);
              return (
                <label
                  key={s.key}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${on ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:border-uk-blue/50"}`}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(s.key)} disabled={disabled} />
                  {on && <Check className="h-3 w-3" />}
                  {s.label}
                </label>
              );
            })}
          </div>
          {err("statuses") && <p role="alert" className="mt-1 text-xs text-destructive">{err("statuses")}</p>}
        </fieldset>

        {preview && (
          <p className="flex items-start gap-2 rounded-lg border border-uk-line bg-uk-surface-2 px-3 py-2 text-sm text-uk-body" data-testid="cleanup-preview">
            <Eye className="mt-0.5 h-4 w-4 text-uk-blue" />
            <span>
              Due now:{" "}
              {rule.what !== "recordings" && (
                <>
                  <strong>{preview.resumes} resume(s)</strong> ({formatBytes(preview.resumeBytes)})
                </>
              )}
              {rule.what === "both" && ", "}
              {rule.what !== "resumes" && (
                <>
                  <strong>recordings of {preview.recordings} interview(s)</strong> ({formatBytes(preview.recordingBytes)})
                </>
              )}
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

export function CleanupForm({ initial }: { initial: CleanupView }) {
  const [data, setData] = useState(initial);
  const [form, setForm] = useState<{ enabled: boolean; rules: FormRule[] }>({ enabled: initial.enabled, rules: initial.rules.map((r) => ({ ...r })) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<CleanupPreview | null>(null);
  const [busy, setBusy] = useState("");

  const apply = (d: CleanupView) => {
    setData(d);
    setForm({ enabled: d.enabled, rules: d.rules.map((r) => ({ ...r })) });
    setPreview(null);
    setErrors({});
  };
  const rulesBody = () => form.rules.map((r) => ({ ...r, days: r.days === "" ? 0 : r.days }));
  const changed = JSON.stringify({ enabled: form.enabled, rules: form.rules }) !== JSON.stringify({ enabled: data.enabled, rules: data.rules });
  const activeRules = form.rules.filter((r) => r.enabled).length;
  const setRule = (i: number, rule: FormRule) => {
    setForm((f) => ({ ...f, rules: f.rules.map((r, j) => (j === i ? rule : r)) }));
    setPreview(null);
  };

  const check = async (): Promise<CleanupPreview | null> => {
    const r = await previewCleanupAction(rulesBody());
    if (!r.ok) {
      setErrors(r.errors ?? {});
      toast.error(r.message);
      return null;
    }
    setPreview(r.preview);
    setErrors({});
    return r.preview;
  };
  const runPreview = async () => {
    setBusy("preview");
    try {
      await check();
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("save");
    try {
      // Before switching on rules that delete files: say how many are due right away.
      if (form.enabled && form.rules.some((r) => r.enabled)) {
        const p = await check();
        if (!p) return;
        const { resumes, recordings, bytes } = p.totals;
        if (resumes || recordings) {
          const ok = await confirmDialog(
            `${resumes} resume(s) and the recordings of ${recordings} interview(s) (${formatBytes(bytes)}) already match the rules and will be deleted at the next run (within 6 hours, or now with “Run now”). Deleted files can’t be brought back. Download a backup first (File storage → Download a backup) if you may need them.`,
            { title: "Delete these files automatically?", confirmLabel: "Save rules", danger: true }
          );
          if (!ok) return;
        }
      }
      const r = await saveCleanupAction({ enabled: form.enabled, rules: rulesBody() });
      if (r.ok) {
        apply(r.view);
        toast.success(r.message);
      } else {
        setErrors(r.errors ?? {});
        toast.error(r.message);
      }
    } finally {
      setBusy("");
    }
  };

  const runNow = async () => {
    const ok = await confirmDialog("The saved rules run now: matching resumes and recordings are deleted for good (up to 200 per rule; the rest at the next runs).", {
      title: "Run the clean-up now?",
      confirmLabel: "Run now",
      danger: true,
    });
    if (!ok) return;
    setBusy("run");
    try {
      const r = await runCleanupAction();
      if (r.ok) {
        apply(r.view);
        toast.success(r.message);
      } else toast.error(r.message);
    } finally {
      setBusy("");
    }
  };

  const last = data.lastRun;
  const disabled = !!busy;
  const canRun = data.enabled && data.rules.some((r) => r.enabled);
  return (
    <div className="space-y-5">
      {!data.runsHere && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <Info className="mt-0.5 h-4 w-4" /> This computer uses the live database, so the clean-up never runs here. The live server runs the saved rules.
        </p>
      )}

      <div className={`flex items-center justify-between gap-4 rounded-2xl border border-uk-line bg-uk-card p-4 sm:p-5 ${form.enabled ? "ring-1 ring-uk-blue/60" : ""}`}>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-uk-heading">Automatic clean-up is {form.enabled ? "ON" : "OFF"}</p>
          <p className="mt-0.5 text-xs text-uk-muted">
            {form.enabled ? `${activeRules} active rule(s), checked every 6 hours.` : "Nothing is deleted automatically. Add rules below, then switch it on and save."}
          </p>
        </div>
        <Switch id="cleanup-enabled" checked={form.enabled} onChange={(v) => setForm((f) => ({ ...f, enabled: v }))} disabled={disabled} label="Automatic clean-up" />
      </div>

      {changed && (
        <p className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-800 dark:text-amber-200" role="status">
          <CircleAlert className="h-4 w-4" /> Unsaved changes. Click “Save rules” to apply them.
        </p>
      )}

      <div className="space-y-4">
        {form.rules.length === 0 && (
          <div className="rounded-xl border border-dashed border-uk-line px-4 py-8 text-center text-sm text-uk-muted">
            No rules yet. Click <strong>Add rule</strong> to choose what is deleted, for which statuses and after how many days.
          </div>
        )}
        {form.rules.map((r, i) => (
          <RuleCard
            key={r.id || `new-${i}`}
            rule={r}
            index={i}
            view={data}
            errors={errors}
            preview={preview?.rules[i]}
            disabled={disabled}
            onChange={(next) => setRule(i, next)}
            onRemove={() => {
              setForm((f) => ({ ...f, rules: f.rules.filter((_, j) => j !== i) }));
              setPreview(null);
            }}
          />
        ))}
      </div>

      {preview && (
        <p className="flex items-center gap-2 rounded-lg border border-uk-line bg-uk-card px-4 py-3 text-sm text-uk-body" role="status">
          <Info className="h-4 w-4 text-uk-blue" />
          <span>
            In total due now: <strong>{preview.totals.resumes} resume(s)</strong> and <strong>the recordings of {preview.totals.recordings} interview(s)</strong>, {formatBytes(preview.totals.bytes)}.
          </span>
        </p>
      )}

      <div className="flex flex-col gap-3 border-t border-uk-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => setForm((f) => ({ ...f, rules: [...f.rules, blank()] }))} disabled={disabled || form.rules.length >= data.limits.maxRules}>
            <Plus className="h-4 w-4" /> Add rule
          </button>
          <button type="button" className={btn} onClick={runPreview} disabled={disabled || !form.rules.length} aria-busy={busy === "preview"}>
            <Eye className="h-4 w-4" /> {busy === "preview" ? "Checking…" : "Show what would be deleted now"}
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.runsHere && (
            <button
              type="button"
              className={`${btn} text-destructive`}
              onClick={runNow}
              disabled={disabled || changed || !canRun}
              title={changed ? "Save the rules first" : !canRun ? "Switch the clean-up on with an active rule and save first" : undefined}
              aria-busy={busy === "run"}
            >
              {busy === "run" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} {busy === "run" ? "Running…" : "Run now"}
            </button>
          )}
          <button type="button" className={primary} onClick={save} disabled={disabled || !changed} aria-busy={busy === "save"}>
            {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {busy === "save" ? "Saving…" : "Save rules"}
          </button>
        </div>
      </div>

      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-uk-muted">
        <span>{last ? <>Last run {when(last.at)} by {last.by}: {last.resumes} resume(s), recordings of {last.recordings} interview(s) deleted</> : "Not run yet."}</span>
        {data.updatedAt && <span>Rules saved {when(data.updatedAt)}{data.updatedBy ? ` by ${data.updatedBy}` : ""}</span>}
        {last?.errors?.length ? <span className="w-full text-destructive">Problems: {last.errors.join(" | ")}</span> : null}
      </p>
    </div>
  );
}
