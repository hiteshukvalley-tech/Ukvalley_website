"use client";

import { useState } from "react";
import { Loader2, Lock, Plus } from "lucide-react";
import { PasswordInput } from "@/components/admin/password-input";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import type { RecordingKeysView } from "@/lib/recording-keys";
import { addRecordingKeyAction, removeRecordingKeyAction } from "./recording-keys-actions";

// Settings → Recording encryption keys (GrowthValley's RecordingKeys card), in Ukvalley's colours.

const when = (d: string) => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const badge = "ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300";

export function RecordingKeysForm({ initial, canEdit }: { initial: RecordingKeysView; canEdit: boolean }) {
  const [k, setK] = useState(initial);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("add");
    setError("");
    try {
      const r = await addRecordingKeyAction(secret);
      if (r.ok) {
        toast.success(r.message);
        setK(r.view);
        setSecret("");
      } else setError(r.message);
    } finally {
      setBusy("");
    }
  };
  const remove = async (id: string) => {
    if (!(await confirmDialog("It can only be removed when no stored recording needs it.", { title: "Remove this recording key?", confirmLabel: "Remove", danger: true }))) return;
    setBusy(id);
    try {
      const r = await removeRecordingKeyAction(id);
      if (r.ok) {
        toast.success(r.message);
        setK(r.view);
      } else toast.error(r.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="rounded-2xl border border-uk-line bg-uk-card p-5">
      <h3 className="flex items-center gap-2 font-semibold text-uk-heading">
        <Lock className="h-4 w-4 text-uk-blue" /> Recording encryption keys
      </h3>
      <p className="mt-1 max-w-2xl text-sm text-uk-muted">
        Every recording is encrypted before it is stored. New recordings use the newest key; older keys are kept so older recordings still play. A key can be removed once no recording needs it.
      </p>
      {k.warning && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{k.warning}</p>}
      <ul className="mt-3 divide-y divide-uk-line text-sm">
        {[...k.keys].reverse().map((key) => (
          <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="font-mono text-uk-heading">Key {key.id}</span> {key.hint && <span className="text-uk-muted">({key.hint})</span>}
              {k.active === key.id && <span className={badge}>In use for new recordings</span>}
              {key.unreadable && <span className="ml-2 text-xs text-destructive">Can&apos;t be read (server secret changed)</span>}
              <span className="block text-xs text-uk-muted">
                Added {when(key.createdAt)}{key.createdBy ? ` by ${key.createdBy}` : ""} · needed by {key.recordings} recording(s)
              </span>
            </span>
            {canEdit && (
              <button
                type="button"
                className="text-xs font-semibold text-destructive underline disabled:opacity-50"
                disabled={!!busy || key.recordings > 0}
                title={key.recordings > 0 ? "Still needed by recordings" : ""}
                onClick={() => remove(key.id)}
              >
                Remove
              </button>
            )}
          </li>
        ))}
        <li className="py-2">
          <span className="text-uk-heading">Server key</span> <span className="text-uk-muted">({k.legacy.source})</span>
          {k.active === "env" && <span className={badge}>In use for new recordings</span>}
          <span className="block text-xs text-uk-muted">Needed by {k.legacy.recordings} recording(s). Always kept.</span>
        </li>
      </ul>
      {canEdit && (
        <form className="mt-3 flex flex-wrap items-start gap-2" onSubmit={add} noValidate>
          <div className="min-w-0 flex-1 basis-64">
            <label htmlFor="rec-key" className="sr-only">New key (optional)</label>
            <PasswordInput
              id="rec-key" className={`h-10 ${error ? "border-destructive" : ""}`} value={secret} onChange={(e) => setSecret(e.target.value)}
              autoComplete="off" placeholder="Leave empty to create a strong key automatically" aria-describedby="rec-key-help"
            />
            <p id="rec-key-help" className={`mt-1 text-xs ${error ? "font-medium text-destructive" : "text-uk-muted"}`}>
              {error || "Or type your own (32+ characters). Keep a copy somewhere safe only if you type it yourself."}
            </p>
          </div>
          <button
            type="submit"
            disabled={!!busy}
            className="btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
          >
            {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add new key
          </button>
        </form>
      )}
    </div>
  );
}
