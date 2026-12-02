"use client";

import { useSyncExternalStore } from "react";
import Link from "@/components/site/intent-link";
import { ArrowRight, TriangleAlert, X } from "lucide-react";

// The "storage" note at the top of every panel page (GrowthValley's StorageBanner):
// amber from the warning level, red when the database is almost or completely full.
// An amber note can be hidden for this browser session; a red one stays.

const HIDE_KEY = "uk-storage-note-hidden";
const listeners = new Set<() => void>();

const readHidden = () => {
  try {
    return sessionStorage.getItem(HIDE_KEY) ?? "";
  } catch {
    return "";
  }
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const TITLES = { full: "Storage full", critical: "Storage almost full", warning: "Storage filling up" } as const;

export function StorageNote({ level, message, canOpenSettings = true }: { level: keyof typeof TITLES; message: string; canOpenSettings?: boolean }) {
  const hidden = useSyncExternalStore(subscribe, readHidden, () => "");
  const red = level !== "warning";
  // Hidden until the level changes (a new, higher level shows the note again).
  if (!red && hidden === level) return null;

  const hide = () => {
    try {
      sessionStorage.setItem(HIDE_KEY, level);
    } catch {
      /* storage unavailable: the note stays */
    }
    listeners.forEach((fn) => fn());
  };

  return (
    <div
      role="alert"
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${red ? "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200" : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100"}`}
    >
      <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold">{TITLES[level]}</p>
        <p>{message}</p>
        {/* File storage settings are admin-only (QA #46): others are told who can fix it. */}
        {canOpenSettings ? (
          <Link href="/admin/account#storage" className="inline-flex items-center gap-1 font-semibold underline">
            Open File storage settings <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <p className="text-xs">Ask an admin to free space or change the file storage.</p>
        )}
      </div>
      {!red && (
        <button type="button" onClick={hide} className="rounded p-1 hover:bg-black/5" aria-label="Hide this note for now">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
