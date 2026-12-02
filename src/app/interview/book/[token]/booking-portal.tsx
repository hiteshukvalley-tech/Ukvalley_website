"use client";

import { useEffect, useRef, useState } from "react";
import { Ban, CalendarCheck, CalendarClock, CircleAlert, CircleCheck, Clock, Info, Loader2, Pause, Repeat, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BookingPageView } from "@/lib/round2/service";

// The candidate's Round 2 booking page (ported from GrowthValley's
// interview/BookingPage.jsx): choose a day and a free time, see the booking
// with its meeting link, change or cancel it until the limit set by HR.

type Tone = "slate" | "amber" | "red" | "green";

async function call(token: string, action: "state" | "book" | "cancel", body?: Record<string, unknown>): Promise<BookingPageView> {
  let res: Response;
  try {
    res = await fetch(`/interview/book/${encodeURIComponent(token)}/api/${action}`, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw Object.assign(new Error("No connection. Please check your internet and try again."), { status: 0 });
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; data?: BookingPageView } | null;
  if (!res.ok || !json?.ok || !json.data) {
    throw Object.assign(new Error(json?.message || `Something went wrong (${res.status}). Please try again.`), { status: res.status });
  }
  return json.data;
}

const btnPrimary = "inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright disabled:opacity-60";
const btnOutline = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const card = "rounded-2xl border border-uk-line bg-uk-card p-6";

function Note({ icon: Icon = Info, tone = "slate", children }: { icon?: React.ComponentType<{ className?: string }>; tone?: Tone; children: React.ReactNode }) {
  const tones: Record<Tone, string> = {
    slate: "border-uk-line bg-uk-card text-uk-body",
    amber: "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200",
    red: "border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200",
    green: "border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
  };
  return (
    <div role={tone === "red" ? "alert" : undefined} className={cn("flex items-start gap-3 rounded-xl border p-4 text-sm", tones[tone])}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Day tabs and the free times of the chosen day; `onPick(start)` books. */
function SlotPicker({ data, busy, onPick, moving }: { data: BookingPageView; busy: boolean; onPick: (start: string) => void; moving: boolean }) {
  const [dayIdx, setDayIdx] = useState(0);
  const [chosen, setChosen] = useState<{ start: string; label: string } | null>(null);
  const days = data.days;
  const day = days[Math.min(dayIdx, Math.max(days.length - 1, 0))];

  if (!days.length) {
    return (
      <Note icon={CalendarClock} tone="amber">
        There are no free times left right now. Please check this page again later, or reply to the invitation email and we will help you.
      </Note>
    );
  }
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-semibold text-uk-heading">1. Choose a day</p>
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Days">
          {days.map((d, i) => (
            <button
              key={d.day}
              type="button"
              role="tab"
              aria-selected={i === dayIdx}
              onClick={() => {
                setDayIdx(i);
                setChosen(null);
              }}
              className={cn(
                "shrink-0 rounded-xl border px-4 py-2.5 text-left text-sm transition-colors",
                i === dayIdx ? "border-uk-blue bg-uk-blue/10 font-semibold text-uk-heading" : "border-uk-line bg-uk-card text-uk-body hover:border-uk-blue/50"
              )}
            >
              <span className="block">{d.label}</span>
              <span className="block text-xs font-normal text-uk-muted">{d.times.length} time{d.times.length === 1 ? "" : "s"}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold text-uk-heading">
          2. Choose a time <span className="font-normal text-uk-muted">({data.timezoneLabel})</span>
        </p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {day.times.map((t) => (
            <button
              key={t.start}
              type="button"
              onClick={() => setChosen(t)}
              aria-pressed={chosen?.start === t.start}
              disabled={busy}
              className={cn(
                "rounded-lg border px-2 py-2.5 text-sm font-medium transition-colors",
                chosen?.start === t.start ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line bg-uk-card text-uk-heading hover:border-uk-blue/60"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-uk-line pt-4">
        <button type="button" className={btnPrimary} disabled={!chosen || busy} onClick={() => chosen && onPick(chosen.start)}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />}
          {chosen ? `${moving ? "Move to" : "Book"} ${day.label}, ${chosen.label}` : "Choose a time first"}
        </button>
        <span className="text-xs text-uk-muted">Each time can be booked by one candidate only.</span>
      </div>
    </div>
  );
}

export function BookingPortal({ token, initial, initialError, initialCanRetry = true, logo }: { token: string; initial: BookingPageView | null; initialError: string; initialCanRetry?: boolean; logo: string }) {
  const [data, setData] = useState<BookingPageView | null>(initial);
  const [error, setError] = useState(initialError);
  // A link that is wrong or gone (400/403/404/410) stays wrong: no "Try again" button for it.
  const [canRetry, setCanRetry] = useState(initialCanRetry);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: Tone; text: string } | null>(null);
  const [changing, setChanging] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const headRef = useRef<HTMLHeadingElement>(null);

  const load = async () => {
    try {
      setData(await call(token, "state"));
      setError("");
    } catch (e) {
      setCanRetry(![400, 403, 404, 410].includes((e as { status?: number }).status ?? 0));
      setError(e instanceof Error ? e.message : "Please try again.");
    }
  };

  useEffect(() => {
    if (flash?.tone === "green") headRef.current?.focus();
  }, [flash]);

  const pick = async (start: string) => {
    setBusy(true);
    setFlash(null);
    try {
      const next = await call(token, "book", { start });
      setData(next);
      setChanging(false);
      setFlash({
        tone: "green",
        text:
          next.emailSent === false
            ? "Your interview is booked. The confirmation email could not be sent right now; your booking is safe and HR can see it."
            : "Your interview is booked. A confirmation email with a calendar invite is on its way.",
      });
    } catch (e) {
      setFlash({ tone: "red", text: e instanceof Error ? e.message : "Please try again." });
      const status = (e as { status?: number }).status;
      if (status === 409 || status === 400) await load();
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setFlash(null);
    try {
      setData(await call(token, "cancel", { reason }));
      setCancelOpen(false);
      setReason("");
      setFlash({ tone: "slate", text: "Your booking is cancelled. You can choose a new time below while the link is valid." });
    } catch (e) {
      setFlash({ tone: "red", text: e instanceof Error ? e.message : "Please try again." });
    } finally {
      setBusy(false);
    }
  };

  const company = data?.company || "Ukvalley Technologies";
  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-uk-surface">
      <header className="border-b border-uk-line bg-uk-card">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo} alt={company} className="h-9 w-auto" />
            <span className="hidden text-sm font-semibold text-uk-heading sm:inline">{company} · Interview booking</span>
          </div>
          {data?.jobTitle && <span className="truncate text-xs text-uk-muted">{data.jobTitle}</span>}
        </div>
      </header>
      <div className="mx-auto max-w-3xl px-4 py-8">{children}</div>
      <footer className="mx-auto max-w-3xl px-4 pb-8 text-center text-xs text-uk-muted">
        Questions? {data?.hrEmail ? <a className="underline" href={`mailto:${data.hrEmail}`}>{data.hrEmail}</a> : "Reply to your invitation email."}
      </footer>
    </div>
  );

  if (error || !data) {
    return shell(
      <Note icon={CircleAlert} tone="red">
        <h1 className="font-semibold">This page could not be opened</h1>
        <p className="mt-1">{error || "This booking link is not complete. Please open the link from your invitation email again."}</p>
        {canRetry && <button type="button" className="mt-3 text-sm font-semibold underline" onClick={load}>Try again</button>}
      </Note>
    );
  }

  const b = data.booking;
  return shell(
    <>
      <h1 ref={headRef} tabIndex={-1} className="font-heading text-2xl font-bold text-uk-heading outline-none">
        {data.status === "booked" ? "Your interview is booked" : `Hello ${data.name}, choose your interview time`}
      </h1>
      <p className="mt-2 text-sm text-uk-body">
        {data.round} for <strong className="text-uk-heading">{data.jobTitle}</strong> at {data.company} · {data.duration} · online{data.meeting === "google" ? " (Google Meet)" : ""} · all times in{" "}
        {data.timezoneLabel === "India time" ? "Indian Standard Time (IST)" : data.timezoneLabel}
      </p>
      {data.agenda && <p className="mt-1 text-sm text-uk-muted">{data.agenda}</p>}

      <div className="mt-6 space-y-5">
        {flash && (
          <Note icon={flash.tone === "red" ? CircleAlert : flash.tone === "green" ? CircleCheck : Info} tone={flash.tone}>
            {flash.text}
          </Note>
        )}
        {data.status === "expired" && <Note icon={Clock} tone="amber">This booking link has expired. If you would still like an interview, please reply to the invitation email.</Note>}
        {data.status === "cancelled" && <Note icon={Ban} tone="amber">This booking was cancelled by our HR team. Please reply to the invitation email if you have any questions.</Note>}
        {data.paused && <Note icon={Pause} tone="amber">Booking is paused at the moment. Please check this page again later.</Note>}

        {data.status === "booked" && b && (
          <section className={card} aria-label="Your booking">
            <p className="flex items-center gap-2 text-lg font-semibold text-uk-heading">
              <CalendarCheck className="h-5 w-5 text-emerald-600" /> {b.text}
            </p>
            <p className="mt-1 text-sm text-uk-muted">
              {data.timezoneLabel}
              {b.interviewer ? ` · Interviewer: ${b.interviewer}` : ""}
            </p>
            {b.meetLink ? (
              <a href={b.meetLink} target="_blank" rel="noreferrer" className={`${btnPrimary} mt-4`}>
                <Video className="h-4 w-4" /> Join the meeting
              </a>
            ) : (
              <p className="mt-4 text-sm text-uk-body">The meeting link will be sent to you by email before the interview.</p>
            )}
            {b.meetLink && <p className="mt-2 break-all text-xs text-uk-muted">{b.meetLink}</p>}
            <p className="mt-4 text-sm text-uk-body">The interview is also in the email we sent you, with a calendar invite. Please join a few minutes early with a working camera and microphone.</p>
            {b.canChange ? (
              <div className="mt-5 flex flex-wrap gap-2 border-t border-uk-line pt-4">
                <button
                  type="button"
                  className={btnOutline}
                  aria-expanded={changing}
                  onClick={() => {
                    setChanging((c) => !c);
                    setCancelOpen(false);
                  }}
                >
                  <Repeat className="h-4 w-4" /> {changing ? "Keep this time" : "Change the time"}
                </button>
                <button
                  type="button"
                  className={`${btnOutline} text-rose-600 dark:text-rose-400`}
                  aria-expanded={cancelOpen}
                  onClick={() => {
                    setCancelOpen((c) => !c);
                    setChanging(false);
                  }}
                >
                  <X className="h-4 w-4" /> Cancel my booking
                </button>
                <span className="w-full text-xs text-uk-muted">You can change or cancel until {b.changeUntilText}.</span>
              </div>
            ) : (
              <p className="mt-4 text-xs text-uk-muted">To change it now, please reply to the invitation email.</p>
            )}
            {cancelOpen && (
              <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                <label htmlFor="reason" className="text-sm font-medium text-uk-heading">Reason (optional)</label>
                <textarea
                  id="reason"
                  className="mt-1 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-heading outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  rows={2}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. I have an exam that day"
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60" disabled={busy} onClick={cancel}>
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />} Yes, cancel the booking
                  </button>
                  <button type="button" className={btnOutline} onClick={() => setCancelOpen(false)}>No, keep it</button>
                </div>
                <p className="mt-2 text-xs text-uk-body">You can choose a new time afterwards with the same link.</p>
              </div>
            )}
          </section>
        )}

        {(data.status === "invited" || (data.status === "booked" && changing)) && !data.paused && (
          <section className={card} aria-label="Free interview times">
            {data.status === "invited" && data.expiresText && (
              <p className="mb-4 text-sm text-uk-body">
                Please book before <strong className="text-uk-heading">{data.expiresText}</strong> ({data.timezoneLabel}).
              </p>
            )}
            {/* key: a fresh day / time choice after every change of the list */}
            <SlotPicker key={JSON.stringify(data.days.map((d) => d.times.length))} data={data} busy={busy} onPick={pick} moving={data.status === "booked"} />
          </section>
        )}
      </div>
    </>
  );
}
