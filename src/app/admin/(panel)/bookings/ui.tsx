"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/site/intent-link";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

// Small pieces shared by Round 2 bookings, its settings and the application card.

export const input =
  "h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-heading outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-[invalid=true]:border-destructive";
export const label = "mb-1 block text-sm font-medium text-uk-heading";
export const btnGhost =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-semibold text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
export const btnSecondary =
  "inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
export const btnPrimary =
  "inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright disabled:opacity-60";
export const btnDanger =
  "inline-flex h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-60";
export const check = "h-4 w-4 accent-[var(--uk-blue)]";

const STATUS_TONE: Record<string, string> = {
  booked: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  invited: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  cancelled: "bg-uk-surface-2 text-uk-muted",
  expired: "bg-red-500/12 text-red-700 dark:text-red-300",
};

export function BookingStatusPill({ status, label: text }: { status: string; label: string }) {
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_TONE[status] ?? "bg-uk-surface-2 text-uk-body")}>{text}</span>;
}

/** The AI interview score (0–100), linked to the interview report. */
export function AiScore({ value, id }: { value: number | null; id: string | null }) {
  if (value === null || value === undefined) return <span className="text-xs text-uk-muted">No AI score</span>;
  const tone = value >= 75 ? "text-emerald-700 dark:text-emerald-300" : value >= 50 ? "text-amber-700 dark:text-amber-300" : "text-red-700 dark:text-red-300";
  const text = <span className={cn("font-semibold tabular-nums", tone)}>{value}/100</span>;
  return id ? <Link href={`/admin/ai-interviews/${id}`} className="hover:underline">{text}</Link> : text;
}

/** "7 Dec 2026, 10:00 am" in India time. */
export const fmt = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export function Modal({ title, onClose, children, footer, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => box.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus(), []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-lenis-prevent
        className={cn("flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-uk-line bg-uk-card text-left shadow-xl", wide ? "max-w-4xl" : "max-w-md")}
      >
        <div className="flex items-center justify-between gap-3 border-b border-uk-line px-5 py-4">
          <h2 className="font-heading text-lg font-semibold text-uk-heading">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-uk-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
