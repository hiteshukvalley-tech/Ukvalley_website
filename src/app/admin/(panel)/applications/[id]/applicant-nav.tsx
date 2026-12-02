"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { applicantNeighbours } from "@/lib/applicant-nav";
import { confirmLeave } from "@/components/admin/leave-guard";

type Nav = NonNullable<ReturnType<typeof applicantNeighbours>>;

/**
 * Previous / Next applicant (as GrowthValley), in the order of the list HR came
 * from, so HR can go through applicants one after another. Keyboard: Alt + ← /
 * Alt + → (not while typing in a field).
 */
export function ApplicantNav({ id }: { id: string }) {
  const router = useRouter();
  const [nav, setNav] = useState<Nav | null>(null);
  useEffect(() => {
    // sessionStorage only exists in the browser: read once mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the saved list once, after hydration
    setNav(applicantNeighbours(id));
  }, [id]);
  useEffect(() => {
    if (!nav) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      const to = e.key === "ArrowLeft" ? nav.prev : nav.next;
      if (!to) return;
      e.preventDefault();
      // Unsaved status / note edits ask first, like the Previous / Next links (as GrowthValley).
      void confirmLeave().then((ok) => ok && router.push(`/admin/applications/${to.id}`));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav, router]);
  if (!nav || nav.total < 2) return null;
  const btn = "inline-flex items-center gap-1 rounded-lg border border-uk-line bg-uk-card px-3 py-1.5 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading";
  const off = "inline-flex items-center gap-1 rounded-lg border border-uk-line/50 px-3 py-1.5 text-sm text-uk-muted/60";
  return (
    <nav aria-label="Other applicants in the list" data-testid="applicant-nav" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-uk-surface-2 px-3 py-2 text-sm">
      {nav.back ? (
        <Link href={nav.back} className="inline-flex items-center gap-1 text-uk-body hover:text-uk-blue hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to the list
        </Link>
      ) : (
        <span />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {nav.prev ? (
          <Link href={`/admin/applications/${nav.prev.id}`} className={btn} title={`Previous: ${nav.prev.name} (Alt + ←)`}>
            <ChevronLeft className="h-4 w-4" /> <span className="max-w-[10rem] truncate">{nav.prev.name}</span>
          </Link>
        ) : (
          <span className={off} aria-disabled="true"><ChevronLeft className="h-4 w-4" /> First</span>
        )}
        <span className="px-1 text-xs tabular-nums text-uk-muted">{nav.index + 1} of {nav.total}</span>
        {nav.next ? (
          <Link href={`/admin/applications/${nav.next.id}`} className={btn} title={`Next: ${nav.next.name} (Alt + →)`}>
            <span className="max-w-[10rem] truncate">{nav.next.name}</span> <ChevronRight className="h-4 w-4" />
          </Link>
        ) : (
          <span className={off} aria-disabled="true">Last <ChevronRight className="h-4 w-4" /></span>
        )}
      </div>
    </nav>
  );
}
