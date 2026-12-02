"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { CheckCircle2, CircleAlert, Info, XCircle } from "lucide-react";

// Shared look of the candidate portal (Ukvalley colours: uk-* tokens).

export const card = "rounded-2xl border border-uk-line bg-uk-card p-6 sm:p-8";
export const roomCard = "rounded-2xl border border-uk-line bg-uk-card p-5 sm:p-6";
export const primary =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-uk-blue px-5 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright disabled:cursor-not-allowed disabled:opacity-50";
export const secondary =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-uk-line px-5 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";
export const danger =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50";
export const linkButton = "text-sm font-medium text-uk-muted underline underline-offset-2 hover:text-uk-heading";
export const input = "w-full rounded-xl border border-input bg-transparent p-3 text-sm text-uk-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const tones = {
  info: "border-uk-blue/30 bg-uk-blue/8 text-uk-heading",
  warn: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  error: "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300",
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
} as const;
const icons = { info: Info, warn: CircleAlert, error: XCircle, ok: CheckCircle2 } as const;

export function Notice({ tone = "info", title, children }: { tone?: keyof typeof tones; title?: string; children?: ReactNode }) {
  const Icon = icons[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${tones[tone]}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Message({ icon: Icon = Info, title, children }: { icon?: typeof Info; title: string; children?: ReactNode }) {
  return (
    <section className={`${card} text-center`}>
      <Icon className="mx-auto h-9 w-9 text-uk-blue" aria-hidden />
      <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">{title}</h1>
      <div className="mx-auto mt-2 max-w-md text-sm text-uk-muted">{children}</div>
    </section>
  );
}

/** mm:ss of a duration in ms (0 when negative). */
export const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

// Drafts kept in this browser (per interview link), so a reload, a crash or a
// camera re-check never loses a long typed answer. Only a convenience: the
// server is the record, and storage may be unavailable.
const draftKey = (part: string) => (typeof window === "undefined" ? "" : `uk-iv-draft:${window.location.pathname}:${part}`);
export function readDraft<T>(part: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(draftKey(part));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function writeDraft(part: string, value: unknown) {
  try {
    if (value === null || value === "") window.localStorage.removeItem(draftKey(part));
    else window.localStorage.setItem(draftKey(part), JSON.stringify(value));
  } catch {}
}

/**
 * Whether the camera and microphone are already allowed for this site, without
 * asking: the Permissions API where it knows them, else device labels (only
 * shown once access was granted).
 */
export async function mediaAlreadyAllowed(): Promise<boolean> {
  try {
    if (navigator.permissions?.query) {
      const [cam, mic] = await Promise.all([
        navigator.permissions.query({ name: "camera" as PermissionName }),
        navigator.permissions.query({ name: "microphone" as PermissionName }),
      ]);
      return cam.state === "granted" && mic.state === "granted";
    }
  } catch {}
  try {
    const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
    const has = (kind: MediaDeviceKind) => devices.some((d) => d.kind === kind && d.label);
    return has("videoinput") && has("audioinput");
  } catch {
    return false;
  }
}

/**
 * When the screen changes (a new step or view), keyboard / screen-reader focus moves to its
 * main heading (h1, else h2) inside `containerRef`; not on the first render (GrowthValley's useFocusHeading).
 */
export function useFocusHeading(containerRef: RefObject<HTMLElement | null>, key: string) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const root = containerRef.current;
    const h = root?.querySelector("h1") ?? root?.querySelector("h2");
    if (!h) return;
    if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
    h.focus({ preventScroll: false });
  }, [containerRef, key]);
}
