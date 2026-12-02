"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calendar, Check, CircleAlert, Cloud, CircleCheck, CircleX, Languages, Loader2, Mail, MessagesSquare, Pencil, Plus, Save, ShieldCheck, Trash2, Video } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/admin/password-input";
import { AdminSelect } from "@/components/admin/admin-select";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import {
  SET_LABEL_MAX, afterRemoveSetText, groupStatusText, setDetails, setLabelError, type GroupView, type SetGroup, type SetView,
} from "@/lib/integration-keys-sets-shared";
import {
  activateSetAction, addSetAction, editSetAction, removeSetAction, testSavedSetAction, testSetFormAction, type SetResult,
} from "./sets-actions";

// Settings → Connected services (GrowthValley's IntegrationSettings Group /
// SetForm / SavedItem): several saved sets per service, one "In use".

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "";
const ICONS: Record<SetGroup, typeof Video> = { smtp: Mail, recordings: Video, r2: Cloud, whatsapp: MessagesSquare, speech: Languages, google: Calendar };

const btn =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const primary =
  "btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60";

function LastTestLine({ t }: { t: SetView["lastTest"] }) {
  if (!t) return <p className="mt-1 text-xs text-uk-muted">Not tested yet.</p>;
  return (
    <p className={`mt-1 flex items-start gap-1 text-xs ${t.ok ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>
      {t.ok ? <CircleCheck className="mt-0.5 h-3 w-3 shrink-0" /> : <CircleX className="mt-0.5 h-3 w-3 shrink-0" />}
      <span className="min-w-0 break-words">
        {t.ok ? "Worked" : "Test failed"} {when(t.at)}
        {!t.ok && t.message ? `: ${t.message}` : ""}
      </span>
    </p>
  );
}

/** Add a new set, or edit one (`set`). Secret boxes left empty keep the saved secrets. */
function SetForm({ g, set, onDone, onCancel }: { g: GroupView; set?: SetView; onDone: () => void; onCancel: () => void }) {
  const first = !g.sets.length;
  const initial = Object.fromEntries(g.fields.map((f) => [f.name, f.secret || !set ? (f.options && !set ? f.options[0].value : "") : set.values[f.name] || ""]));
  const [label, setLabel] = useState(set ? set.label : first ? "Main" : "");
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [activate, setActivate] = useState(first);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "test">("");
  const idp = `int-${g.group}-${set ? set.id : "new"}`;
  const changed = g.fields.some((f) => values[f.name] !== initial[f.name]);

  const setField = (n: string, v: string) => {
    setValues((x) => ({ ...x, [n]: v }));
    setErrors((x) => ({ ...x, [n]: "" }));
    setFailed("");
  };

  const run = async (kind: "save" | "test", fn: () => Promise<SetResult>) => {
    setBusy(kind);
    setErrors({});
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
        toast.error(Object.values(r.errors ?? {}).find(Boolean) || r.message);
      }
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const save = (saveAnyway = false) => {
    const le = setLabelError(label);
    if (le) {
      setErrors({ label: le });
      return;
    }
    void run("save", () =>
      set
        ? editSetAction(g.group, set.id, { label: label.trim(), ...(changed ? { values } : {}), saveAnyway })
        : addSetAction(g.group, { label: label.trim(), values, activate, saveAnyway })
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
      <h4 className="text-sm font-semibold text-uk-heading">{set ? `Edit “${set.label}”` : `Add a new ${g.noun}`}</h4>
      <div className="space-y-2">
        <Label htmlFor={`${idp}-label`} className="text-uk-heading">
          Name<span className="-ml-1 text-destructive" aria-hidden>*</span>
        </Label>
        <Input
          id={`${idp}-label`} value={label} maxLength={SET_LABEL_MAX} placeholder="e.g. Main bucket, Backup key" className="h-10"
          onChange={(e) => { setLabel(e.target.value); setErrors((x) => ({ ...x, label: "" })); }}
          aria-invalid={!!errors.label} aria-describedby={`${idp}-label-help`}
        />
        <p id={`${idp}-label-help`} className={`text-xs ${errors.label ? "font-medium text-destructive" : "text-uk-muted"}`}>{errors.label || "Only for you, to tell the saved sets apart."}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {g.fields.map((f) => {
          const id = `${idp}-${f.name}`;
          const err = errors[f.name];
          const saved = set?.secretHints[f.name];
          const help = f.secret && saved ? `${saved} saved. Leave empty to keep it.` : f.hint + (f.envValue && !f.secret ? ` In the server's .env: ${f.envValue}` : "");
          return (
            <div key={f.name} className={`space-y-2 ${f.secret ? "sm:col-span-2" : ""}`}>
              <Label htmlFor={id} className="text-uk-heading">
                {f.label}
                {f.required && <span className="-ml-1 text-destructive" aria-hidden>*</span>}
              </Label>
              {f.options ? (
                <AdminSelect id={id} options={f.options} value={values[f.name] || f.options[0].value} onChange={(v) => setField(f.name, v)} invalid={!!err} describedBy={`${id}-help`} />
              ) : f.secret ? (
                <PasswordInput
                  id={id} value={values[f.name]} autoComplete="off" spellCheck={false} placeholder={saved ? `${saved} (saved)` : f.placeholder}
                  onChange={(e) => setField(f.name, e.target.value)} aria-invalid={!!err} aria-describedby={`${id}-help`}
                />
              ) : (
                <Input
                  id={id} value={values[f.name]} autoComplete="off" spellCheck={false} placeholder={f.placeholder} className="h-10 font-mono text-sm"
                  onChange={(e) => setField(f.name, e.target.value)} aria-invalid={!!err} aria-describedby={`${id}-help`}
                />
              )}
              <p id={`${id}-help`} className={`text-xs ${err ? "font-medium text-destructive" : "text-uk-muted"}`}>{err || help}</p>
            </div>
          );
        })}
      </div>
      {!set && !first && (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
          <span>
            <span className="font-medium text-uk-heading">Use it straight away</span>
            <span className="block text-xs text-uk-muted">Otherwise it is kept as a spare: click “Use this” later to switch.</span>
          </span>
        </label>
      )}
      {failed && (
        <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          {failed}
          <button type="button" className="ml-2 font-semibold underline" disabled={!!busy} onClick={() => save(true)}>
            Save anyway
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={!!busy} onClick={() => void run("test", () => testSetFormAction(g.group, values, set?.id))}>
            {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Test
          </button>
          <button type="button" className={btn} disabled={!!busy} onClick={onCancel}>Cancel</button>
        </div>
        <button type="submit" className={primary} disabled={!!busy}>
          {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {busy === "save" ? (set && !changed ? "Saving…" : "Testing and saving…") : "Save"}
        </button>
      </div>
      <p className="text-xs text-uk-muted">New settings are tested before saving. Secrets are stored encrypted and never shown again.</p>
    </form>
  );
}

function Group({ g, canEdit }: { g: GroupView; canEdit: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<string | null>(null); // null, "add" or the id of the set being edited
  const [busy, setBusy] = useState<{ id: string; action: string } | null>(null);
  const [, startRefresh] = useTransition();
  const reload = () => startRefresh(() => router.refresh());
  const Icon = ICONS[g.group];

  const act = async (id: string, action: string, fn: () => Promise<SetResult>) => {
    setBusy({ id, action });
    try {
      const r = await fn();
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      reload();
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  };
  const activate = async (s: SetView) => {
    if (g.group === "recordings" && !(await confirmDialog(`Use “${s.label}”? New recordings are stored with it. Recordings already stored in another bucket play only while the set in use reaches that bucket.`))) return;
    if (g.group === "google" && !(await confirmDialog(`Use “${s.label}”? If its client ID is different, Google Calendar is disconnected and must be connected again.`))) return;
    void act(s.id, "activate", () => activateSetAction(g.group, s.id));
  };
  const remove = async (s: SetView) => {
    if (!(await confirmDialog(`Remove “${s.label}”? Its keys are deleted from the panel.${afterRemoveSetText(g, s.id)}`))) return;
    void act(s.id, "remove", () => removeSetAction(g.group, s.id));
  };
  const done = () => {
    setMode(null);
    reload();
  };
  const full = g.sets.length >= g.maxSets;

  return (
    <div id={`integration-${g.group}`} className="scroll-mt-24 rounded-2xl border border-uk-line bg-uk-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
            <Icon className="h-5 w-5 text-uk-blue" /> {g.title}
          </h3>
          <p className="mt-1 max-w-2xl text-sm text-uk-muted">{g.about}</p>
        </div>
        <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${g.ready ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-uk-surface-2 text-uk-muted"}`}>
          {g.ready ? <CircleCheck className="h-3 w-3" /> : <CircleX className="h-3 w-3" />} <span className="min-w-0 break-words">{groupStatusText(g)}</span>
        </span>
      </div>

      {g.sets.length > 0 ? (
        <ul className="mt-3 divide-y divide-uk-line">
          {g.sets.map((s) => {
            const b = busy?.id === s.id ? busy.action : "";
            const warning = s.unreadable.length
              ? "A saved secret can’t be read any more (the server’s secret key changed). Edit it and enter it again."
              : !s.ready ? "Not complete: edit it and fill in the required fields." : "";
            return (
              <li key={s.id} className="py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-uk-heading">
                      <span className="min-w-0 break-words">{s.label}</span>
                      {s.active && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <Check className="h-3 w-3" /> In use
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 break-all text-xs text-uk-muted">{setDetails(g.group, s)}</p>
                    {warning && (
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-300">
                        <CircleAlert className="mt-0.5 h-3 w-3 shrink-0" /> {warning}
                      </p>
                    )}
                    <LastTestLine t={s.lastTest} />
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      {!s.active && (
                        <button type="button" className={btn} disabled={!!busy} onClick={() => void activate(s)}>
                          {b === "activate" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Use this
                        </button>
                      )}
                      <button type="button" className={btn} disabled={!!busy} onClick={() => void act(s.id, "test", () => testSavedSetAction(g.group, s.id))}>
                        {b === "test" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />} Test
                      </button>
                      <button type="button" className={btn} disabled={!!busy} onClick={() => setMode(mode === s.id ? null : s.id)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </button>
                      <button type="button" className={`${btn} text-destructive`} disabled={!!busy} onClick={() => void remove(s)}>
                        {b === "remove" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Remove
                      </button>
                    </div>
                  )}
                </div>
                {mode === s.id && <SetForm key={`${s.id}-${s.updatedAt}`} g={g} set={s} onDone={done} onCancel={() => setMode(null)} />}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-uk-muted">{g.ready ? "No sets saved here: the settings in the server's .env are used." : "Nothing saved yet."}</p>
      )}

      {canEdit &&
        (mode === "add" ? (
          <SetForm g={g} onDone={done} onCancel={() => setMode(null)} />
        ) : (
          <div className="mt-3">
            <button type="button" className={btn} disabled={full || !!busy} onClick={() => setMode("add")} title={full ? `At most ${g.maxSets} sets` : ""}>
              <Plus className="h-4 w-4" /> Add new set
            </button>
            {full && <p className="mt-1 text-xs text-uk-muted">At most {g.maxSets} saved sets. Remove one you no longer need first.</p>}
          </div>
        ))}
    </div>
  );
}

/** Every service with saved sets. Callers have checked canManageKeys for `canEdit`. */
export function IntegrationSets({ groups, canEdit }: { groups: GroupView[]; canEdit: boolean }) {
  return (
    <div className="space-y-5">
      {groups.map((g) => (
        <Group key={g.group} g={g} canEdit={canEdit} />
      ))}
    </div>
  );
}
