"use client";

import { useState } from "react";
import { ArrowRight, CalendarClock, CircleX, Inbox, ListChecks, Mail, MailX } from "lucide-react";

/** One line of the timeline (built on the server). */
export type ActivityEvent = { at: string; icon: "applied" | "status" | "interview" | "cancel" | "mail" | "mail-failed"; title: string; detail: string };

const ICONS = { applied: Inbox, status: ArrowRight, interview: CalendarClock, cancel: CircleX, mail: Mail, "mail-failed": MailX };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Everything about the application in time order, newest first (as GrowthValley's ActivityTimeline). */
export function ActivityTimeline({ events, since }: { events: ActivityEvent[]; since: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(0, 12);
  return (
    <section data-testid="activity-timeline" className="rounded-2xl border border-uk-line bg-uk-card p-6" aria-labelledby="timeline-h">
      <div className="flex items-center gap-2">
        <ListChecks className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
        <h2 id="timeline-h" className="font-heading text-lg font-semibold text-uk-heading">Activity</h2>
      </div>
      <p className="mt-1 text-sm text-uk-muted">
        Status changes (who and when), interviews and emails, newest first.{since ? " Status changes are recorded from 30 Nov 2026." : ""}
      </p>
      <ol className="mt-4 space-y-3">
        {shown.map((e, i) => {
          const Icon = ICONS[e.icon];
          const failed = e.icon === "mail-failed";
          return (
            <li key={i} className="flex gap-3">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${failed ? "bg-destructive/10 text-destructive" : "bg-uk-surface-2 text-uk-body"}`}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-medium text-uk-heading">{e.title}</p>
                <p className="break-words text-xs text-uk-muted">{when(e.at)}{e.detail ? ` · ${e.detail}` : ""}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {events.length > 12 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 inline-flex h-8 items-center rounded-lg px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2">
          {all ? "Show less" : `Show all ${events.length}`}
        </button>
      )}
    </section>
  );
}
