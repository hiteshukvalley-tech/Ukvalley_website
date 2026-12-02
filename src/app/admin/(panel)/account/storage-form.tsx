"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Cloud, Database, FileText, HardDrive, Loader2, RefreshCw, Save, Server, TriangleAlert, Video } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/admin/toast";
import {
  AREA_INFO, DB_QUOTA_RANGE, DISK_WIPE_NOTE, FILE_AREAS, STORES, STORE_ABOUT, STORE_LABELS, WARN_RANGE, formatBytes,
  type CountsByStore, type FileArea, type StoreId,
} from "@/lib/storage-shared";
import { refreshStorageAction, saveStorageSettingsAction } from "./storage-actions";

const ghost =
  "inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const ICON: Record<StoreId, typeof Database> = { database: Database, disk: HardDrive, s3: Server, r2: Cloud };
const AREA_ICON: Record<FileArea, typeof Video> = { resumes: FileText, recordings: Video };

/** Refresh: reads the figures again now, then says what happened. */
export function StorageRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={ghost}
      disabled={pending}
      aria-busy={pending}
      onClick={() =>
        start(async () => {
          const r = await refreshStorageAction();
          if (r.ok) toast.success(r.message);
          else toast.error(r.message);
          router.refresh();
        })
      }
    >
      <RefreshCw className={`h-4 w-4 ${pending ? "animate-spin" : ""}`} /> {pending ? "Refreshing…" : "Refresh"}
    </button>
  );
}

type FormValues = { resumes: StoreId; recordings: StoreId; dbQuotaMb: string; warnPercent: string };

/**
 * Where new résumés and recordings are saved (GrowthValley's File storage choices) and the warning
 * settings: the database size limit and from which level the note shows.
 */
export function StorageSettingsForm({
  initial, canEdit, changed, counts, ready, fallback,
}: {
  initial: FormValues;
  canEdit: boolean;
  changed: string;
  counts: CountsByStore | null;
  ready: Record<StoreId, boolean>;
  fallback: Record<FileArea, boolean>;
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const dirty = (Object.keys(initial) as (keyof FormValues)[]).some((k) => form[k] !== initial[k]);

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveStorageSettingsAction(form);
          setErrors(r.errors ?? {});
          if (r.ok) toast.success(r.message);
          else toast.error(r.message);
          if (r.ok) router.refresh();
        });
      }}
    >
      {FILE_AREAS.map((area) => {
        const Icon = AREA_ICON[area];
        return (
          <fieldset key={area} className="rounded-2xl border border-uk-line bg-uk-card p-5" aria-describedby={errors[area] ? `${area}-error` : undefined}>
            <legend className="sr-only">{AREA_INFO[area].title}: where new files are saved</legend>
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-uk-heading">
              <Icon className="h-4 w-4 text-uk-blue" /> {AREA_INFO[area].title}: save new files in
            </p>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {STORES.map((s) => {
                const off = !ready[s];
                const checked = form[area] === s;
                const SIcon = ICON[s];
                const c = counts?.[area][s];
                return (
                  <label
                    key={s}
                    className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm transition ${checked ? "border-uk-blue bg-uk-blue/10" : "border-uk-line hover:border-uk-blue/50"} ${off || !canEdit ? "cursor-not-allowed opacity-60" : ""}`}
                  >
                    <span className="flex items-center gap-2 font-medium text-uk-heading">
                      <input
                        type="radio" name={`store-${area}`} value={s} checked={checked} disabled={off || !canEdit || pending}
                        onChange={() => setForm((f) => ({ ...f, [area]: s }))} className="accent-uk-blue"
                      />
                      <SIcon className="h-4 w-4" /> {STORE_LABELS[s]}
                    </span>
                    <span className="text-xs text-uk-muted">{off ? "Not set up yet." : STORE_ABOUT[s]}</span>
                    <span className="text-xs text-uk-body">Now: {c?.count ?? 0} {AREA_INFO[area].unit}{c?.bytes ? ` · ${formatBytes(c.bytes)}` : ""}</span>
                  </label>
                );
              })}
            </div>
            {form[area] === "disk" && (
              <p className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {DISK_WIPE_NOTE}
              </p>
            )}
            {errors[area] && <p id={`${area}-error`} className="mt-2 text-sm font-medium text-destructive">{errors[area]}</p>}
            {fallback[area] && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">The bucket chosen is not set up any more, so new files go to MongoDB for now.</p>}
          </fieldset>
        );
      })}

      <details className="rounded-2xl border border-uk-line bg-uk-card p-5 text-sm" open={!!(errors.dbQuotaMb || errors.warnPercent) || undefined}>
        <summary className="cursor-pointer font-medium text-uk-heading">Warning settings</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="db-quota" className="text-uk-heading">Database size limit (MB)</Label>
            <Input
              id="db-quota" type="number" min={DB_QUOTA_RANGE.min} step={1} inputMode="numeric" className="h-10" disabled={!canEdit}
              value={form.dbQuotaMb} onChange={(e) => setForm((f) => ({ ...f, dbQuotaMb: e.target.value }))}
              aria-invalid={!!errors.dbQuotaMb} aria-describedby="db-quota-help"
            />
            <p id="db-quota-help" className={`text-xs ${errors.dbQuotaMb ? "font-medium text-destructive" : "text-uk-muted"}`}>
              {errors.dbQuotaMb || "The storage of your MongoDB Atlas plan: 512 for the free plan."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="warn-pct" className="text-uk-heading">Show the warning from (%)</Label>
            <Input
              id="warn-pct" type="number" min={WARN_RANGE.min} max={WARN_RANGE.max} step={1} inputMode="numeric" className="h-10" disabled={!canEdit}
              value={form.warnPercent} onChange={(e) => setForm((f) => ({ ...f, warnPercent: e.target.value }))}
              aria-invalid={!!errors.warnPercent} aria-describedby="warn-pct-help"
            />
            <p id="warn-pct-help" className={`text-xs ${errors.warnPercent ? "font-medium text-destructive" : "text-uk-muted"}`}>
              {errors.warnPercent || "A note appears at the top of the admin and HR panels from this level (red from 90%)."}
            </p>
          </div>
        </div>
      </details>
      {canEdit && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {changed && <span className="text-xs text-uk-muted">{changed}</span>}
          <button type="button" className={ghost} disabled={!dirty || pending} onClick={() => { setForm(initial); setErrors({}); }}>
            Undo changes
          </button>
          <button
            type="submit"
            disabled={!dirty || pending}
            className="btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {pending ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </form>
  );
}
