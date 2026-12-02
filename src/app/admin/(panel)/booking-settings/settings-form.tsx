"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import {
  BarChart3, CalendarCheck, CalendarClock, Check, Copy, Link2, ListChecks, Loader2, Mail, Plus, RefreshCw, RotateCcw, Save, Trash2, TriangleAlert, UserPlus, Users, Video, X,
} from "lucide-react";
import { toast } from "@/components/admin/toast";
import { useUnsavedChanges } from "@/components/admin/leave-guard";
import { DAYS, DAY_NAMES, MAX_INTERVIEWERS, type DateHours, type FieldErrors, type Interviewer, type Round2Settings, type TimeRange, type Weekday } from "@/lib/round2/shared";
import type { Conflict, GoogleView, JobOption } from "@/lib/round2/service";
import { conflictsAction, previewAction, reopenBookingAction, saveGoogleClientAction, saveSettingsAction, testGoogleAction } from "../bookings/actions";
import { disconnectGoogleAction } from "../ai-interviews/actions";
import { Modal, btnDanger, btnGhost, btnPrimary, btnSecondary, check, input, label } from "../bookings/ui";

// Round 2 booking settings form, ported from GrowthValley's BookingSettings page.

// Monday first, as GrowthValley shows the week.
const WEEK: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
const dateText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
const todayYmd = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

function timeZones(): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    /* older browser */
  }
  return [...new Set(["Asia/Kolkata", "UTC", ...list])];
}

type Props = {
  initial: Round2Settings;
  conflicts: Conflict[];
  defaults: { texts: Round2Settings["texts"] };
  placeholders: string[];
  durations: number[];
  jobs: JobOption[];
  google: GoogleView;
  canConnectGoogle: boolean;
  /** may see and change the Google OAuth client ID and secret (admins only) */
  canEditGoogleClient: boolean;
  /** the OAuth redirect URI to add in Google Cloud */
  googleRedirectUri: string;
  updatedAt: string | null;
  updatedBy: string;
};

type Ask = { title: string; message: string; confirmLabel: string; danger?: boolean };

/** A confirmation with its own title, message and button (as GrowthValley's confirm dialog). */
function useConfirm() {
  const [ask, setAsk] = useState<(Ask & { resolve: (ok: boolean) => void }) | null>(null);
  const confirm = (a: Ask) => new Promise<boolean>((resolve) => setAsk({ ...a, resolve }));
  const close = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };
  const dialog = ask ? (
    <Modal
      title={ask.title}
      onClose={() => close(false)}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={() => close(false)}>Cancel</button>
          <button type="button" className={ask.danger ? btnDanger : btnPrimary} onClick={() => close(true)}>{ask.confirmLabel}</button>
        </>
      }
    >
      <p className="text-sm text-uk-body">{ask.message}</p>
    </Modal>
  ) : null;
  return { confirm, dialog };
}

const GOOGLE_RESULTS: Record<string, [string, "success" | "error"]> = {
  connected: ["Google is connected: each booking now gets its own Google Meet link.", "success"],
  denied: ["Google was not connected: the permission was not given.", "error"],
  expired: ["The Google connect page was open too long. Please press Connect Google again.", "error"],
  failed: ["Google could not be connected. See the message under Google Meet and try again.", "error"],
};

const errorsUnder = (errors: FieldErrors, key: string) => Object.entries(errors).filter(([k]) => k === key || k.startsWith(`${key}.`)).map(([, m]) => m);

function Section({ title, icon: Icon, hint, children }: { title: string; icon: React.ComponentType<{ className?: string }>; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-uk-line bg-uk-card p-6">
      <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
        <Icon className="h-5 w-5 text-uk-blue" /> {title}
      </h2>
      {hint && <p className="mt-1 text-sm text-uk-muted">{hint}</p>}
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

function Toggle({ id, checked, onChange, text, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; text: string; hint?: string }) {
  return (
    <label htmlFor={id} className="flex items-start gap-3">
      <input id={id} type="checkbox" className={`${check} mt-0.5`} checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-sm">
        <span className="font-medium text-uk-heading">{text}</span>
        {hint && <span className="block text-xs text-uk-muted">{hint}</span>}
      </span>
    </label>
  );
}

function Field({ id, text, hint, error, children, className = "" }: { id: string; text: string; hint?: string; error?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={id} className={label}>{text}</label>
      {children}
      {(error || hint) && <p id={`${id}-help`} className={`mt-1 text-xs ${error ? "text-destructive" : "text-uk-muted"}`}>{error || hint}</p>}
    </div>
  );
}

function NumberField({ id, text, hint, value, onChange, min, max, error }: { id: string; text: string; hint?: string; value: number | ""; onChange: (v: number | "") => void; min: number; max: number; error?: string }) {
  return (
    <Field id={id} text={text} hint={hint} error={error}>
      <input id={id} type="number" min={min} max={max} className={`${input} w-32`} value={value} aria-invalid={!!error} aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
    </Field>
  );
}

/** Time ranges of one day (from–to chips with remove, plus "Hours"). */
function Ranges({ ranges, onChange, name }: { ranges: TimeRange[]; onChange: (r: TimeRange[]) => void; name: string }) {
  return (
    <>
      {ranges.map((r, i) => (
        <span key={i} className="flex items-center gap-1 rounded-lg bg-uk-surface-2 px-2 py-1">
          <input aria-label={`${name} from`} type="time" className={`${input} h-8 w-28 py-0`} value={r.from} onChange={(e) => onChange(ranges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
          <span className="text-uk-muted">–</span>
          <input aria-label={`${name} to`} type="time" className={`${input} h-8 w-28 py-0`} value={r.to} onChange={(e) => onChange(ranges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} />
          <button type="button" className="p-1 text-uk-muted hover:text-destructive" aria-label={`Remove ${name} ${r.from}–${r.to}`} onClick={() => onChange(ranges.filter((_, j) => j !== i))}>
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      <button type="button" className={btnGhost} disabled={ranges.length >= 6} onClick={() => onChange([...ranges, ranges.length ? { from: "14:00", to: "18:00" } : { from: "10:00", to: "13:00" }])}>
        <Plus className="h-3.5 w-3.5" /> Hours
      </button>
    </>
  );
}

function WeekHours({ week, errors, onChange }: { week: Round2Settings["week"]; errors: FieldErrors; onChange: (w: Round2Settings["week"]) => void }) {
  const setDay = (d: Weekday, ranges: TimeRange[]) => onChange({ ...week, [d]: ranges });
  const copyMonday = () => onChange(Object.fromEntries(DAYS.map((d) => [d, d === "sat" || d === "sun" ? week[d] : week.mon.map((r) => ({ ...r }))])) as Round2Settings["week"]);
  return (
    <div className="space-y-2">
      {WEEK.map((d) => (
        <div key={d} className="flex flex-wrap items-center gap-2 border-b border-uk-line py-2 last:border-0">
          <span className="w-24 text-sm font-medium text-uk-heading">{DAY_NAMES[d]}</span>
          {!week[d]?.length && <span className="text-sm text-uk-muted">Closed</span>}
          <Ranges ranges={week[d] ?? []} name={DAY_NAMES[d]} onChange={(r) => setDay(d, r)} />
          {errorsUnder(errors, `week.${d}`).map((m, k) => (
            <span key={k} className="w-full text-xs text-destructive sm:pl-24">{m}</span>
          ))}
        </div>
      ))}
      <button type="button" className={btnGhost} onClick={copyMonday}>
        <Copy className="h-3.5 w-3.5" /> Copy Monday to Tuesday–Friday
      </button>
      {errors.week && <p className="text-sm text-destructive">{errors.week}</p>}
    </div>
  );
}

function DateList({ dates, onChange, id, what = "Day off", error }: { dates: string[]; onChange: (d: string[]) => void; id: string; what?: string; error?: string }) {
  const [day, setDay] = useState("");
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <input id={id} type="date" aria-label={what} className={`${input} w-44`} min={todayYmd()} value={day} onChange={(e) => setDay(e.target.value)} />
        <button
          type="button"
          className={btnGhost}
          disabled={!day || dates.includes(day)}
          onClick={() => {
            onChange([...dates, day].sort());
            setDay("");
          }}
        >
          <Plus className="h-3.5 w-3.5" /> Add {what.toLowerCase()}
        </button>
      </div>
      {dates.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {dates.map((d) => (
            <li key={d} className="flex items-center gap-1 rounded-full bg-uk-surface-2 px-3 py-1 text-sm text-uk-body">
              {dateText(d)}
              <button type="button" aria-label={`Remove ${d}`} className="text-uk-muted hover:text-destructive" onClick={() => onChange(dates.filter((x) => x !== d))}>
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Dates with their own hours. Company: replaces that weekday's hours. Interviewer: the only hours they are free that date. */
function DateHoursList({ list, onChange, errors, field, idPrefix, addText }: { list: DateHours[]; onChange: (l: DateHours[]) => void; errors: FieldErrors; field: string; idPrefix: string; addText: string }) {
  const [day, setDay] = useState("");
  return (
    <div className="space-y-2">
      {list.map((x, i) => (
        <div key={x.date} className="flex flex-wrap items-center gap-2 border-b border-uk-line py-2 last:border-0">
          <span className="w-40 text-sm font-medium text-uk-heading">{dateText(x.date)}</span>
          <Ranges ranges={x.ranges} name={dateText(x.date)} onChange={(ranges) => onChange(list.map((y, j) => (j === i ? { ...y, ranges } : y)))} />
          <button type="button" className={`${btnGhost} text-rose-600 dark:text-rose-400`} onClick={() => onChange(list.filter((_, j) => j !== i))}>
            <Trash2 className="h-3.5 w-3.5" /> Remove date
          </button>
          {errorsUnder(errors, `${field}.${i}`).map((m, k) => (
            <span key={k} className="w-full text-xs text-destructive sm:pl-40">{m}</span>
          ))}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <input id={`${idPrefix}-date`} type="date" aria-label={addText} className={`${input} w-44`} min={todayYmd()} value={day} onChange={(e) => setDay(e.target.value)} />
        <button
          type="button"
          className={btnGhost}
          disabled={!day || list.some((x) => x.date === day) || list.length >= 100}
          onClick={() => {
            onChange([...list, { date: day, ranges: [{ from: "10:00", to: "13:00" }] }].sort((a, b) => (a.date < b.date ? -1 : 1)));
            setDay("");
          }}
        >
          <Plus className="h-3.5 w-3.5" /> {addText}
        </button>
      </div>
      {errors[field] && <p className="text-xs text-destructive">{errors[field]}</p>}
    </div>
  );
}

/** One interviewer's own availability: weekdays, days off, dates with their own hours. */
function Availability({ p, errors, prefix, onChange }: { p: Interviewer; errors: FieldErrors; prefix: string; onChange: (patch: Partial<Interviewer>) => void }) {
  const days = p.days ?? [];
  const daysOff = p.daysOff ?? [];
  const dates = p.dates ?? [];
  const summary = [
    days.length ? WEEK.filter((d) => days.includes(d)).map((d) => DAY_NAMES[d].slice(0, 3)).join(", ") : "every day with interview hours",
    daysOff.length && `${daysOff.length} day${daysOff.length === 1 ? "" : "s"} off`,
    dates.length && `${dates.length} date${dates.length === 1 ? "" : "s"} with own hours`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <details className="mt-3 rounded-lg border border-uk-line p-3" open={Object.keys(errors).some((k) => k.startsWith(`${prefix}.days`) || k.startsWith(`${prefix}.dates`))}>
      <summary className="cursor-pointer text-sm text-uk-body">
        Free: <strong className="text-uk-heading">{summary}</strong>
      </summary>
      <div className="mt-3 space-y-4">
        <div>
          <p className="text-sm font-medium text-uk-heading">Days they take interviews</p>
          <p className="text-xs text-uk-muted">None ticked = every day that has interview hours. Only inside the company hours below.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEEK.map((d) => (
              <label key={d} className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${days.includes(d) ? "border-uk-blue bg-uk-blue/10 text-uk-heading" : "border-uk-line text-uk-body"}`}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--uk-blue)]" checked={days.includes(d)} onChange={(e) => onChange({ days: e.target.checked ? WEEK.filter((x) => x === d || days.includes(x)) : days.filter((x) => x !== d) })} />
                {DAY_NAMES[d].slice(0, 3)}
              </label>
            ))}
          </div>
        </div>
        <div>
          <p className="text-sm font-medium text-uk-heading">Their days off</p>
          <p className="text-xs text-uk-muted">Leave, travel, busy days: no interviews for this person that day (others may still take them).</p>
          <div className="mt-2">
            <DateList id={`${prefix}-off`} dates={daysOff} error={errors[`${prefix}.daysOff`]} onChange={(v) => onChange({ daysOff: v })} />
          </div>
        </div>
        <div>
          <p className="text-sm font-medium text-uk-heading">Free only at these hours on a date</p>
          <p className="text-xs text-uk-muted">E.g. free only 15:00–17:00 on Thursday. Overrides their weekdays for that date.</p>
          <div className="mt-2">
            <DateHoursList list={dates} errors={errors} field={`${prefix}.dates`} idPrefix={`${prefix}-dates`} addText="Add date" onChange={(v) => onChange({ dates: v })} />
          </div>
        </div>
      </div>
    </details>
  );
}

function Interviewers({ list, jobs, errors, onChange }: { list: Interviewer[]; jobs: JobOption[]; errors: FieldErrors; onChange: (l: Interviewer[]) => void }) {
  const set = (i: number, patch: Partial<Interviewer>) => onChange(list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="space-y-4">
      {!list.length && <p className="text-sm text-uk-muted">No interviewers yet. Add the people who take the Round 2 interviews.</p>}
      {list.map((p, i) => {
        const e = (k: string) => errors[`interviewers.${i}.${k}`];
        return (
          <div key={p.id} className={`rounded-xl border border-uk-line p-4 ${p.active === false ? "bg-uk-surface-2 opacity-75" : ""}`}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field id={`iv-${p.id}-name`} text="Name" error={e("name")}>
                <input id={`iv-${p.id}-name`} className={input} maxLength={100} value={p.name} aria-invalid={!!e("name")} onChange={(ev) => set(i, { name: ev.target.value })} />
              </Field>
              <Field id={`iv-${p.id}-email`} text="Email" error={e("email")} hint="Gets the calendar invite and reminders.">
                <input id={`iv-${p.id}-email`} type="email" className={input} maxLength={200} value={p.email} aria-invalid={!!e("email")} onChange={(ev) => set(i, { email: ev.target.value })} />
              </Field>
              <Field id={`iv-${p.id}-phone`} text="Phone (optional)">
                <input id={`iv-${p.id}-phone`} className={input} maxLength={30} value={p.phone ?? ""} onChange={(ev) => set(i, { phone: ev.target.value })} />
              </Field>
              <Field id={`iv-${p.id}-link`} text="Own meeting link" error={e("meetLink")} hint="Their fixed Google Meet / Zoom link (used when meeting links are per interviewer, or if Google fails).">
                <input id={`iv-${p.id}-link`} className={input} maxLength={300} placeholder="https://meet.google.com/…" value={p.meetLink ?? ""} aria-invalid={!!e("meetLink")} onChange={(ev) => set(i, { meetLink: ev.target.value })} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer text-sm text-uk-body">
                  Jobs: <strong className="text-uk-heading">{p.jobs?.length ? `${p.jobs.length} selected` : "all jobs"}</strong>
                </summary>
                <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-uk-line p-3 sm:grid-cols-2">
                  {jobs.map((j) => (
                    <label key={j.id} className="flex items-center gap-2 text-sm text-uk-body">
                      <input
                        type="checkbox"
                        className={check}
                        checked={(p.jobs ?? []).some((x) => x.toLowerCase() === j.id.toLowerCase())}
                        onChange={(ev) => set(i, { jobs: ev.target.checked ? [...(p.jobs ?? []), j.id] : (p.jobs ?? []).filter((x) => x.toLowerCase() !== j.id.toLowerCase()) })}
                      />
                      <span className="truncate">{j.title}</span>
                      {j.status !== "open" && <span className="text-xs text-uk-muted">({j.status})</span>}
                    </label>
                  ))}
                  <p className="text-xs text-uk-muted sm:col-span-2">None ticked = this interviewer takes interviews for every job.</p>
                </div>
              </details>
              <div className="flex items-center gap-3">
                <Toggle id={`iv-${p.id}-active`} checked={p.active !== false} onChange={(v) => set(i, { active: v })} text="Active" />
                <button type="button" className={`${btnGhost} text-rose-600 dark:text-rose-400`} onClick={() => onChange(list.filter((_, j) => j !== i))}>
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            </div>
            <Availability p={p} errors={errors} prefix={`interviewers.${i}`} onChange={(patch) => set(i, patch)} />
          </div>
        );
      })}
      {errors.interviewers && <p className="text-sm text-destructive">{errors.interviewers}</p>}
      <button
        type="button"
        className={btnSecondary}
        disabled={list.length >= MAX_INTERVIEWERS}
        onClick={() => onChange([...list, { id: newId(), name: "", email: "", phone: "", meetLink: "", active: true, jobs: [], days: [], daysOff: [], dates: [] }])}
      >
        <UserPlus className="h-4 w-4" /> Add interviewer
      </button>
    </div>
  );
}

/** Booked interviews that no longer fit the saved availability: HR lets the candidate choose again. */
function Conflicts({ list, onDone }: { list: Conflict[]; onDone: () => void }) {
  const [busy, setBusy] = useState("");
  const { confirm, dialog } = useConfirm();
  if (!list.length) return null;
  const reopen = async (c: Conflict) => {
    const ok = await confirm({
      title: `Let ${c.candidateName} choose a new time?`,
      message: `The interview on ${c.text} is removed and ${c.candidateName} gets an email with the booking link to choose a new free time. Reason in the email: “${c.reason}”`,
      confirmLabel: "Free the time and email the candidate",
    });
    if (!ok) return;
    setBusy(c.id);
    const r = await reopenBookingAction(c.id, c.reason).catch(() => ({ ok: false, message: "Something went wrong." }));
    toast.result(r, "The candidate was emailed to choose a new time");
    setBusy("");
    onDone();
  };
  return (
    <section role="alert" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6">
      <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
        <TriangleAlert className="h-5 w-5 text-amber-600" />
        {list.length} booked interview{list.length === 1 ? " no longer fits" : "s no longer fit"} the availability
      </h2>
      <p className="mt-1 text-sm text-uk-body">Booked before the change. Let the candidate choose a new time, or move it yourself on the application page. If you keep it, the interview stays as booked.</p>
      <ul className="mt-4 divide-y divide-amber-500/30">
        {list.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <Link href={`/admin/applications/${c.applicationId}`} className="font-medium text-uk-heading hover:text-uk-blue">{c.candidateName}</Link>
              <span className="text-sm text-uk-muted"> · {c.position}</span>
              <p className="text-sm text-uk-body">{c.text}{c.interviewerName ? ` with ${c.interviewerName}` : ""}</p>
              <p className="text-xs text-amber-800 dark:text-amber-300">{c.reason}</p>
            </div>
            <button type="button" className={btnSecondary} disabled={!!busy} onClick={() => reopen(c)}>
              {busy === c.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Let candidate choose a new time
            </button>
          </li>
        ))}
      </ul>
      {dialog}
    </section>
  );
}

function GoogleCard({ google, canConnect, canEditClient, redirectUri }: { google: GoogleView; canConnect: boolean; canEditClient: boolean; redirectUri: string }) {
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<"" | "save" | "test" | "disconnect">("");
  // GrowthValley's Google card: the OAuth client is pasted here (Site settings → API keys stays the fallback).
  const [form, setForm] = useState({ clientId: google.clientId, clientSecret: "", calendarId: google.calendarId || "primary" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const run = async (what: "save" | "test" | "disconnect", fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch {
      toast.error("Something went wrong. Please try again.");
    } finally {
      setBusy("");
      router.refresh();
    }
  };
  const save = () =>
    run("save", async () => {
      setErrs({});
      const r = await saveGoogleClientAction(form);
      if (!r.ok && "errors" in r && r.errors) setErrs(r.errors as Record<string, string>);
      toast.result(r, "Google client saved");
    });
  const test = () =>
    run("test", async () => {
      const r = await testGoogleAction();
      toast.result(r, "Google Meet works.");
    });
  const disconnect = async () => {
    const ok = await confirm({
      title: "Disconnect Google?",
      message: "New bookings will no longer get a Google Meet link (each interviewer’s own link is used instead). Existing bookings keep their links.",
      confirmLabel: "Disconnect",
      danger: true,
    });
    if (!ok) return;
    run("disconnect", async () => {
      const r = await disconnectGoogleAction();
      toast.result(r, "Google disconnected.");
    });
  };
  // A route handler that redirects to Google's consent page: a full page load, not client navigation.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  const connect = () => window.location.assign("/admin/ai-interviews/settings/google/connect?from=booking");
  const copy = () =>
    navigator.clipboard
      ?.writeText(redirectUri)
      .then(() => toast.success("Copied"))
      .catch(() => toast.error("Could not copy. Select the address and copy it by hand."));
  return (
    <div className="rounded-xl border border-uk-line p-4">
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-uk-heading">
        <Video className="h-4 w-4" /> Google Meet (Google Calendar)
        {google.connected ? (
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">Connected{google.email ? `: ${google.email}` : ""}</span>
        ) : (
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">Not connected</span>
        )}
      </p>
      {google.lastError && <p className="mt-2 text-sm text-destructive">{google.lastError}</p>}
      {google.unreadable && <p className="mt-2 text-sm text-destructive">The saved Google token can&apos;t be read (AUTH_SECRET changed). Connect Google again.</p>}
      <p className="mt-2 text-sm text-uk-body">
        Round 2 uses the same Google account as AI interviews.{" "}
        {!google.configured
          ? "Paste the Google OAuth client ID and secret below (or add them in Site settings → API keys), Save, then connect Google here."
          : google.connected
            ? "Each booking gets its own Meet link in that account's calendar."
            : "Press Connect Google and allow access."}
      </p>
      {canEditClient ? (
      <>
      <details className="mt-3 text-sm text-uk-body" open={!google.clientId && !google.configured}>
        <summary className="cursor-pointer font-medium text-uk-heading">How to set it up (once, about 10 minutes)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            Open{" "}
            <a className="underline" href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">console.cloud.google.com</a>{" "}
            with the Google account whose calendar should hold the interviews and create a project.
          </li>
          <li>APIs &amp; Services → Library → enable <strong>Google Calendar API</strong>.</li>
          <li>OAuth consent screen: choose <em>Internal</em> (Google Workspace) or <em>External</em> and add this account as a test user.</li>
          <li>
            Credentials → Create credentials → OAuth client ID → <em>Web application</em>. Under Authorised redirect URIs add exactly:
            <span className="mt-1 flex flex-wrap items-center gap-2">
              <code className="break-all rounded bg-uk-surface-2 px-2 py-1 text-xs text-uk-heading">{redirectUri}</code>
              <button type="button" className={btnGhost} onClick={copy}>
                <Copy className="h-3 w-3" /> Copy
              </button>
            </span>
          </li>
          <li>Paste the client ID and secret below, Save, then press <strong>Connect Google</strong> and allow access.</li>
        </ol>
      </details>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Field id="g-client" text="OAuth client ID" error={errs.clientId} hint={google.source === "keys" && !google.clientId ? "Empty: the client ID in Site settings → API keys is used." : undefined}>
          <input id="g-client" aria-describedby="g-client-help" className={input} maxLength={200} value={form.clientId} aria-invalid={!!errs.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value.trim() })} placeholder="…apps.googleusercontent.com" />
        </Field>
        <Field id="g-secret" text="Client secret" error={errs.clientSecret} hint={google.hasSecret ? "Saved. Leave empty to keep it." : undefined}>
          <input id="g-secret" type="password" autoComplete="off" className={input} maxLength={200} value={form.clientSecret} aria-invalid={!!errs.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} />
        </Field>
        <Field id="g-cal" text="Calendar ID" error={errs.calendarId} hint="“primary” = the account’s main calendar.">
          <input id="g-cal" aria-describedby="g-cal-help" className={input} maxLength={200} value={form.calendarId} aria-invalid={!!errs.calendarId} onChange={(e) => setForm({ ...form, calendarId: e.target.value.trim() })} />
        </Field>
      </div>
      </>
      ) : (
        <p className="mt-3 text-xs text-uk-muted">The Google OAuth client (ID and secret) is set up by an admin in Site settings → API keys.</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {canEditClient && (
          <button type="button" className={btnSecondary} disabled={!!busy} onClick={save}>
            {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save client
          </button>
        )}
        {/* Always shown, as on GrowthValley: disabled until the client ID and secret are saved. */}
        {canConnect && (
          <button type="button" className={btnPrimary} disabled={!!busy || !google.configured} onClick={connect} title={google.configured ? undefined : "Save the client ID and secret first"}>
            <Link2 className="h-4 w-4" /> {google.connected ? "Connect again" : "Connect Google"}
          </button>
        )}
        {google.connected && (
          <button type="button" className={btnSecondary} disabled={!!busy} onClick={test}>
            {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Test
          </button>
        )}
        {canConnect && google.connected && (
          <button type="button" className={`${btnGhost} h-10 text-rose-600 dark:text-rose-400`} disabled={!!busy} onClick={disconnect}>
            {busy === "disconnect" && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Disconnect
          </button>
        )}
        {!canConnect && <p className="text-xs text-uk-muted">Connecting Google needs access to AI interviews.</p>}
      </div>
      {dialog}
    </div>
  );
}

type Preview = { interviewers: number; days: { day: string; label: string; places: number }[]; places: number; oneAtATime: boolean };

function FreePlaces({ jobs, version }: { jobs: JobOption[]; version: number }) {
  const [job, setJob] = useState("");
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    // Only the newest answer counts (switching jobs quickly must not show another job's places).
    let live = true;
    previewAction(job)
      .then((r) => {
        if (!live) return;
        if (r.ok && r.data) {
          setData(r.data);
          setError("");
        } else setError(r.message);
      })
      .catch(() => live && setError("Could not load the free places."));
    return () => {
      live = false;
    };
  }, [job, version]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="pv-job" className="text-sm text-uk-body">Free places for</label>
        <select id="pv-job" className={`${input} w-auto`} value={job} onChange={(e) => setJob(e.target.value)}>
          <option value="">Interviewers for every job</option>
          {jobs.filter((j) => j.status === "open").map((j) => (
            <option key={j.id} value={j.id}>{j.title}</option>
          ))}
        </select>
      </div>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      {data && (
        <div className="mt-3">
          <p className="text-sm text-uk-body">
            <strong className="text-uk-heading">{data.places}</strong> free interview place{data.places === 1 ? "" : "s"} over <strong className="text-uk-heading">{data.days.length}</strong> day
            {data.days.length === 1 ? "" : "s"} with <strong className="text-uk-heading">{data.interviewers}</strong> interviewer{data.interviewers === 1 ? "" : "s"} (saved settings, after existing bookings
            {data.oneAtATime ? "; one candidate at any time, so one place per free time" : ""}).
          </p>
          {data.days.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {data.days.map((d) => (
                <li key={d.day} className="rounded-lg bg-uk-surface-2 px-3 py-1 text-xs text-uk-body">{d.label}: {d.places}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

type Form = Omit<Round2Settings, "gapMinutes" | "daysAhead" | "minNoticeHours" | "changeUntilHours" | "linkValidDays" | "remindAfterHours"> & {
  gapMinutes: number | "";
  daysAhead: number | "";
  minNoticeHours: number | "";
  changeUntilHours: number | "";
  linkValidDays: number | "";
  remindAfterHours: number | "";
};

export function BookingSettingsForm(p: Props) {
  const router = useRouter();
  const [saved, setSaved] = useState<Round2Settings>(p.initial);
  const [form, setForm] = useState<Form>(p.initial);
  const [conflicts, setConflicts] = useState(p.conflicts);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, start] = useTransition();
  const [version, setVersion] = useState(0);
  const [savedAt, setSavedAt] = useState({ at: p.updatedAt, by: p.updatedBy });
  const zones = useMemo(() => timeZones(), []);

  // Back from Google's consent page: ?google=connected|denied|expired|failed
  useEffect(() => {
    const url = new URL(window.location.href);
    const g = url.searchParams.get("google");
    if (!g) return;
    const [text, kind] = GOOGLE_RESULTS[g] ?? GOOGLE_RESULTS.failed;
    if (kind === "success") toast.success(text);
    else toast.error(text);
    url.searchParams.delete("google");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);

  const dirty = !same(saved, form);
  // Asks before leaving with unsaved changes (closing the tab, panel links, shell navigation).
  useUnsavedChanges(dirty);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const fe = (k: string) => errors[k];

  const save = () =>
    start(async () => {
      setErrors({});
      const r = await saveSettingsAction(form).catch(() => ({ ok: false as const, message: "Could not save. Please try again." }));
      if (!r.ok) {
        const errs = "errors" in r && r.errors ? r.errors : {};
        setErrors(errs);
        toast.error(Object.keys(errs).length ? "Please check the highlighted fields." : r.message);
        return;
      }
      // The server cleaned the values (sorted ranges, new ids…): use them.
      if (r.data) {
        setSaved(r.data.settings);
        setForm(r.data.settings);
      }
      router.refresh();
      setConflicts(r.data?.conflicts ?? []);
      setSavedAt({ at: new Date().toISOString(), by: r.data?.by ?? "" });
      setVersion((v) => v + 1);
      if (r.data?.conflicts.length) {
        toast.error(r.message);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else toast.success(r.message);
    });

  // Half-typed times or an empty box count as nothing (no NaN in the hint).
  const slotLen = Number(form.slotMinutes) || 0;
  const gapLen = Number(form.gapMinutes) || 0;
  const capacityPerDay = (form.week.mon ?? []).reduce((n, r) => {
    if (!/^\d\d:\d\d$/.test(r.from || "") || !/^\d\d:\d\d$/.test(r.to || "") || slotLen <= 0) return n;
    const [fh, fm] = r.from.split(":").map(Number);
    const [th, tm] = r.to.split(":").map(Number);
    const len = th * 60 + tm - (fh * 60 + fm);
    return n + (len >= slotLen ? Math.floor((len - slotLen) / (slotLen + gapLen)) + 1 : 0);
  }, 0);

  return (
    <div className="space-y-6 pb-24">
      <Conflicts
        list={conflicts}
        onDone={() => {
          conflictsAction().then((r) => r.ok && setConflicts(r.data ?? [])).catch(() => {});
          setVersion((v) => v + 1);
        }}
      />

      <Section title="Booking" icon={CalendarCheck}>
        <Toggle id="enabled" checked={form.enabled} onChange={(v) => set({ enabled: v })} text="Candidates can book Round 2 interviews" hint="Off: links can’t be sent and open links show “Booking is paused”." />
        <Toggle
          id="autoSend"
          checked={form.autoSend}
          onChange={(v) => set({ autoSend: v })}
          text="Send the booking link automatically"
          hint="When the AI auto-shortlist moves a candidate on (AI interview settings → Automation), or HR records the decision “Next round” on an AI interview. You can always send links by hand too."
        />
        <Toggle
          id="oneAtATime"
          checked={form.oneAtATime}
          onChange={(v) => set({ oneAtATime: v })}
          text="Only one candidate at any time (across all interviewers)"
          hint="On: a time is offered only when no interviewer (of any job) has a booking or another interview then, break included, so interviews never run in parallel. Off: each free interviewer can take a candidate at the same time. Bookings already made stay as they are."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="roundName" text="Round name" hint="Shown to the candidate and in the emails, e.g. “Round 2 – HR interview”.">
            <input id="roundName" className={input} maxLength={100} value={form.roundName} onChange={(e) => set({ roundName: e.target.value })} />
          </Field>
          <Field id="agenda" text="What the interview covers (optional)">
            <input id="agenda" className={input} maxLength={500} value={form.agenda} onChange={(e) => set({ agenda: e.target.value })} />
          </Field>
        </div>
      </Section>

      <Section title="Interviewers" icon={Users} hint="Who takes the interviews. Candidates never choose a person: each booking goes to the least busy free interviewer for that job.">
        <Interviewers list={form.interviewers} jobs={p.jobs} errors={errors} onChange={(interviewers) => set({ interviewers })} />
      </Section>

      <Section title="When interviews can be booked" icon={CalendarClock} hint={form.interviewers.length ? `With these hours one interviewer can take about ${capacityPerDay} interviews on a Monday.` : "Add at least one interviewer above: without one, no time can be booked."}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="slotMinutes" text="Interview length" error={fe("slotMinutes")}>
            <select id="slotMinutes" className={input} value={form.slotMinutes} onChange={(e) => set({ slotMinutes: Number(e.target.value) })}>
              {p.durations.map((d) => (
                <option key={d} value={d}>{d} minutes</option>
              ))}
            </select>
          </Field>
          <NumberField id="gapMinutes" text="Break between interviews (minutes)" value={form.gapMinutes} onChange={(v) => set({ gapMinutes: v })} min={0} max={120} error={fe("gapMinutes")} />
          <Field id="timezone" text="Time zone" error={fe("timezone")} hint="Times are shown to candidates in this zone.">
            {/* Type to search (400+ zones), India first; as the company time zone in AI interview settings. */}
            <input
              id="timezone"
              list="booking-tz-list"
              autoComplete="off"
              spellCheck={false}
              className={input}
              value={form.timezone}
              placeholder="Type to search, e.g. Asia/Kolkata"
              onChange={(e) => set({ timezone: e.target.value.trim() })}
            />
            <datalist id="booking-tz-list">
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
          </Field>
        </div>
        <div>
          <p className="mb-1 text-sm font-medium text-uk-heading">Weekly hours</p>
          <WeekHours week={form.week} errors={errors} onChange={(week) => set({ week })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="startDate" text="First interview day (optional)" error={fe("startDate")} hint="Empty = from today.">
            <input id="startDate" type="date" className={input} value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          </Field>
          <Field id="endDate" text="Last interview day (optional)" error={fe("endDate")} hint="Empty = no end date.">
            <input id="endDate" type="date" className={input} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
          </Field>
          <NumberField id="daysAhead" text="Show days ahead" hint="How far ahead candidates can book (1–90)." value={form.daysAhead} onChange={(v) => set({ daysAhead: v })} min={1} max={90} error={fe("daysAhead")} />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium text-uk-heading">Days off (holidays)</p>
          <p className="mb-2 text-xs text-uk-muted">No Round 2 interviews at all that day (for one person only, use their days off under Interviewers).</p>
          <DateList id="dayoff" dates={form.blockedDates} error={fe("blockedDates")} onChange={(blockedDates) => set({ blockedDates })} />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium text-uk-heading">Special hours on a date</p>
          <p className="mb-2 text-xs text-uk-muted">Different hours for one date instead of its weekly hours, e.g. open a Saturday, or only the morning on a busy day.</p>
          <DateHoursList list={form.specialDays ?? []} errors={errors} field="specialDays" idPrefix="special" addText="Add date with special hours" onChange={(specialDays) => set({ specialDays })} />
        </div>
      </Section>

      <Section title="Rules for candidates" icon={ListChecks}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <NumberField id="minNoticeHours" text="Book at least (hours ahead)" hint="Times sooner than this are not offered." value={form.minNoticeHours} onChange={(v) => set({ minNoticeHours: v })} min={0} max={168} error={fe("minNoticeHours")} />
          <NumberField id="changeUntilHours" text="Change / cancel until (hours before)" hint="After that, the candidate must reply to the email." value={form.changeUntilHours} onChange={(v) => set({ changeUntilHours: v })} min={0} max={168} error={fe("changeUntilHours")} />
          <NumberField id="linkValidDays" text="Link valid for (days)" hint="Unused links expire after this." value={form.linkValidDays} onChange={(v) => set({ linkValidDays: v })} min={1} max={60} error={fe("linkValidDays")} />
          <NumberField id="remindAfterHours" text="Remind to book after (hours)" hint="One reminder if not booked yet. 0 = no reminder." value={form.remindAfterHours} onChange={(v) => set({ remindAfterHours: v })} min={0} max={168} error={fe("remindAfterHours")} />
        </div>
      </Section>

      <Section title="Meeting links" icon={Video} hint="The link goes into the confirmation email, the calendar invites and the candidate’s booking page.">
        <fieldset className="space-y-2" aria-describedby="meeting-help">
          {(
            [
              ["google", "Google Meet: a new link for every booking", "Needs Google connected below. If Google fails, the interviewer’s own link is used."],
              ["interviewer", "Each interviewer’s own meeting link", "Their fixed link (above). Safe because one interviewer never has two interviews at once."],
              ["none", "No link (HR adds it later)", "The emails say the link follows."],
            ] as const
          ).map(([v, text, hint]) => (
            <label key={v} className="flex items-start gap-3">
              <input type="radio" name="meeting" className={`${check} mt-1`} checked={form.meeting === v} onChange={() => set({ meeting: v })} />
              <span className="text-sm">
                <span className="font-medium text-uk-heading">{text}</span>
                <span className="block text-xs text-uk-muted">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {fe("meeting") && <p id="meeting-help" className="text-sm text-destructive">{fe("meeting")}</p>}
        {form.meeting === "google" && !p.google.connected && <p className="text-sm text-amber-700 dark:text-amber-300">Google is not connected yet: connect it below, or bookings will use each interviewer’s own link.</p>}
        <GoogleCard key={`${p.google.clientId}|${p.google.calendarId}`} google={p.google} canConnect={p.canConnectGoogle} canEditClient={p.canEditGoogleClient} redirectUri={p.googleRedirectUri} />
      </Section>

      <Section
        title="Emails to the candidate"
        icon={Mail}
        hint={`Placeholders: ${p.placeholders.join(" ")}. The booking button is added automatically. After booking, the usual “Interview Scheduled” email with the calendar invite is sent.`}
      >
        {(
          [
            ["invite", "Booking link"],
            ["reminder", "Reminder to book"],
          ] as const
        ).map(([k, text]) => (
          <div key={k} className="space-y-3 rounded-xl border border-uk-line p-4">
            <p className="text-sm font-semibold text-uk-heading">{text}</p>
            <Field id={`t-${k}-subject`} text="Subject">
              <input id={`t-${k}-subject`} className={input} maxLength={200} value={form.texts[k].subject} onChange={(e) => set({ texts: { ...form.texts, [k]: { ...form.texts[k], subject: e.target.value } } })} />
            </Field>
            <Field id={`t-${k}-message`} text="Message">
              <textarea id={`t-${k}-message`} className={`${input} h-auto py-2`} rows={6} maxLength={4000} value={form.texts[k].message} onChange={(e) => set({ texts: { ...form.texts, [k]: { ...form.texts[k], message: e.target.value } } })} />
            </Field>
            <button type="button" className={btnGhost} onClick={() => set({ texts: { ...form.texts, [k]: p.defaults.texts[k] } })}>
              <RotateCcw className="h-3.5 w-3.5" /> Default text
            </button>
          </div>
        ))}
      </Section>

      <Section title="Free places" icon={BarChart3} hint="How many interviews can still be booked with the saved settings.">
        <FreePlaces jobs={p.jobs} version={version} />
      </Section>

      <div className="sticky bottom-0 z-10 -mx-4 border-t border-uk-line bg-uk-card/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnPrimary} disabled={saving || !dirty} onClick={save}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save settings
          </button>
          {dirty ? (
            <span className="text-sm text-amber-700 dark:text-amber-300">Unsaved changes</span>
          ) : (
            <span className="text-sm text-uk-muted">{savedAt.at ? `Saved ${new Date(savedAt.at).toLocaleString("en-IN")}${savedAt.by ? ` by ${savedAt.by}` : ""}` : "Not saved yet"}</span>
          )}
          {Object.keys(errors).length > 0 && <span className="text-sm text-destructive">Please fix the fields marked in red.</span>}
        </div>
      </div>
    </div>
  );
}
