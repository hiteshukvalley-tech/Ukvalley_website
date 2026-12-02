"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, CalendarClock, Camera, Check, CheckCircle2, CircleAlert, Clock, Hourglass, Info, ListChecks, Loader2, MailCheck, MessagesSquare, RefreshCw, Send, Video, Wifi, XCircle,
} from "lucide-react";
import type { PortalState } from "@/lib/ai-interview/portal";
import { ACCOMMODATION_NOTE_MAX } from "@/lib/ai-interview/types";
import { call, onLinkReplaced, onStartsUsed, setPortalToken, type ApiResult } from "./client-api";
import { canFullscreen } from "./use-fair-play";
import { useOnline } from "./use-integrity";
import { pickMime, useRecorder } from "./use-recorder";
import { speechInputSupported, streamingSupported } from "./use-speech";
import { Practice } from "./practice";
import { Room } from "./room";
import { Message, Notice, card, danger, input, linkButton, mediaAlreadyAllowed, primary, secondary, useFocusHeading } from "./ui";

// The candidate's interview, start to finish (as on GrowthValley's Portal.jsx):
// welcome → consent → camera / microphone / connection check → ready (rules,
// practice question) → the interview room → completed. A candidate who cannot
// use a camera or microphone can ask for another way instead (HR decides;
// nobody is rejected for it). Consent can be withdrawn at any time. Coming back
// to an interview under way with the camera and microphone still allowed skips
// the full device check: a short "Welcome back" step, then straight in. The
// server decides the phase (state.phase); this page only shows it.

type Api = (action: string, body?: Record<string, unknown>) => Promise<ApiResult>;
type Screen = "welcome" | "consent" | "device" | "ready" | "help" | "withdraw";

/**
 * Tells the server which step this page is on before the start, and any problem noted there, so HR
 * can see where an opened link got stuck (QA #27). Fire-and-forget: never blocks the candidate.
 */
const reportStep = (step: string, note = "") => void call("step", note ? { step, note } : { step });

const noSubscribe = () => () => {};
function useBrowser<T>(read: () => T, server: T): T {
  return useSyncExternalStore(noSubscribe, read, () => server);
}

const ROOM_PHASES = ["preparing", "waiting", "interview", "test", "finish"];

// The deadline in the candidate's own time, plus the company's time zone (AI interview settings →
// time zone, default India time) when the candidate is somewhere else (GrowthValley's localDeadline).
const INDIA = ["Asia/Kolkata", "Asia/Calcutta"];
const zoneName = (tz: string, at: Date) => {
  if (INDIA.includes(tz)) return "India time";
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz, timeZoneName: "long" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value || tz;
  } catch {
    return tz;
  }
};
function localDeadline(iso: string | null, companyTz = "Asia/Kolkata"): string {
  if (!iso) return "";
  const at = new Date(iso);
  let tz = companyTz || "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    tz = "Asia/Kolkata";
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const local = at.toLocaleString(undefined, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  if (zone === tz || (INDIA.includes(zone) && INDIA.includes(tz))) return `${local} (${zoneName(tz, at)})`;
  const theirs = at.toLocaleString(INDIA.includes(tz) ? "en-IN" : "en-GB", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
  return `${local} your time (${theirs} ${zoneName(tz, at)})`;
}

// Dates in the candidate's own locale and time zone exist only in the browser: the
// server (another locale, time zone and ICU data) would print different text and
// break hydration (React #418). The server render shows the company time, fixed
// format; the browser then swaps in the candidate's own time.
const validZone = (tz: string | undefined) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz || "Asia/Kolkata" });
    return tz || "Asia/Kolkata";
  } catch {
    return "Asia/Kolkata";
  }
};
function companyTime(iso: string | null, tz: string | undefined, opts: Intl.DateTimeFormatOptions): string {
  if (!iso) return "";
  const zone = validZone(tz);
  const at = new Date(iso);
  return `${at.toLocaleString("en-IN", { timeZone: zone, ...opts })} (${zoneName(zone, at)})`;
}
function Deadline({ iso, tz }: { iso: string | null; tz?: string }) {
  const server = companyTime(iso, tz, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: true });
  return <>{useBrowser(() => localDeadline(iso, tz), server)}</>;
}
/** A date in the viewer's locale (browser only); the server render shows it in company time. */
function LocalTime({ iso, tz, opts, companyTz }: { iso: string; tz?: string; opts: Intl.DateTimeFormatOptions; companyTz?: string }) {
  const read = () => {
    try {
      return new Date(iso).toLocaleString(undefined, { ...(tz ? { timeZone: tz } : {}), ...opts });
    } catch {
      return new Date(iso).toLocaleString();
    }
  };
  return <>{useBrowser(read, companyTime(iso, tz ?? companyTz, opts))}</>;
}

/**
 * "I need more time" (GrowthValley's ExtendDeadline): the candidate moves the deadline once by
 * the days HR allows. A confirm step first; afterwards the new deadline is shown.
 */
function ExtendDeadline({ state, api }: { state: PortalState; api: Api }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const days = state.extend.days;
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
  }, [asking]);
  const extend = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const res = await api("extend");
    setBusy(false);
    setAsking(false);
    if (res.ok) setDone(true);
    else setError(res.status === 404 && !/replaced|link is not valid/i.test(res.message ?? "") ? "Extending the deadline is not available right now. Please reply to your invitation email if you need more time." : res.message ?? "Something went wrong. Please try again.");
  };
  if (done) {
    return (
      <div className="mt-4">
        <Notice tone="ok" title="Your deadline has been extended">
          You can now take the interview until <strong><Deadline iso={state.closesAt} tz={state.companyTimeZone} /></strong>.
        </Notice>
      </div>
    );
  }
  if (!state.extend.canExtend && !error) return null;
  return (
    <div className="mt-4" data-testid="extend-deadline">
      {error && <Notice tone="error">{error}</Notice>}
      {state.extend.canExtend && !asking && (
        <button type="button" className={`${secondary} mt-2 h-10`} onClick={() => setAsking(true)}>
          <CalendarClock className="h-4 w-4" /> I need more time
        </button>
      )}
      {state.extend.canExtend && asking && (
        <div className="mt-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200" role="group" aria-labelledby="extend-q">
          <p id="extend-q" className="font-semibold">
            Extend your deadline by {days} day{days === 1 ? "" : "s"}? You can only do this once.
          </p>
          <p className="mt-1">Current deadline: <Deadline iso={state.closesAt} tz={state.companyTimeZone} />.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button ref={confirmRef} type="button" className={`${primary} h-10`} disabled={busy} onClick={() => void extend()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Yes, extend by {days} day{days === 1 ? "" : "s"}
            </button>
            <button type="button" className={`${secondary} h-10`} disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function InterviewPortal({ token, initial, logo }: { token: string; initial: PortalState; logo: string }) {
  const [state, setState] = useState(initial);
  const recorder = useRecorder(token);
  const [segment, setSegment] = useState<number | null>(null);
  const [roomActive, setRoomActive] = useState(false);
  // HR sent a new link while this page was open (the old one now answers "not valid").
  const [replaced, setReplaced] = useState(false);
  setPortalToken(token);
  useEffect(() => onLinkReplaced(() => setReplaced(true)), []);
  // Every start allowed is used (any request, also the room's own): "Interview paused" (GrowthValley's onStartsUsed).
  useEffect(
    () =>
      onStartsUsed((next) => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        setState((cur) => (next ? next : { ...cur, phase: "resume_limit" }));
      }),
    []
  );

  const api: Api = useCallback(async (action, body = {}) => {
    const res = await call(action, body);
    if (res.state) setState(res.state);
    return res;
  }, []);

  // The room once started in this page (it then also shows the end); a fresh page with only "finish" left completes without the camera.
  const inRoom = roomActive ? ROOM_PHASES.includes(state.phase) || state.phase === "completed" : ROOM_PHASES.includes(state.phase) && state.phase !== "finish";
  const running = ROOM_PHASES.includes(state.phase);
  // Focus moves to the heading of each new screen (the steps inside Flow and the room do the same for theirs).
  const mainRef = useRef<HTMLElement>(null);
  useFocusHeading(mainRef, `${replaced ? "replaced" : ""}|${inRoom ? "room" : state.phase}`);

  // Mid-interview: tell the server when the page closes.
  useEffect(() => {
    if (!running) return;
    const onHide = () => navigator.sendBeacon?.(`/interview/${token}/api/interrupt`, new Blob([JSON.stringify({ reason: "page closed" })], { type: "application/json" }));
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [running, token]);

  // Connection lost mid-interview: tell the candidate; when it is back, note it for HR (a technical problem, never against the answers).
  const online = useOnline((ms) => {
    if (!running || ms < 3000) return;
    void call("flag", { kind: "offline", note: `${Math.round(ms / 1000)} s` });
  });

  const onStarted = (res: ApiResult) => {
    if (typeof res.segment === "number") setSegment(res.segment);
    setRoomActive(true);
    if (res.state && res.state.answered > 0) void call("flag", { kind: "reconnected" });
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-uk-line bg-uk-card">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo} alt={state.company} className="h-9 w-auto" />
            <span className="hidden text-sm font-semibold text-uk-heading sm:inline">{state.company} · AI Interview</span>
          </div>
          {state.position && <span className="truncate text-xs text-uk-muted">{state.position}</span>}
        </div>
      </header>
      <main ref={mainRef} id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-8">
        {running && !online && (
          <div role="alert" className="mb-5 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            <Wifi className="mt-0.5 h-4 w-4 shrink-0" />
            <span>You&apos;re offline. Stay on this page: your recording keeps going and uploads when the connection is back. Answers can be submitted once you&apos;re online again.</span>
          </div>
        )}
        {replaced ? (
          <div className="mx-auto max-w-3xl">
            <Message icon={MailCheck} title="This link was replaced">
              <p className="font-medium text-uk-heading">This link was replaced — check your email for the new link.</p>
              <p className="mt-2">Our HR team has sent you a new interview link. Your answers so far are saved: open the new link from your latest invitation email to continue.</p>
            </Message>
          </div>
        ) : inRoom ? (
          <WithWithdraw state={state} api={api} show={state.phase !== "completed"}>
            <Room state={state} api={api} recorder={recorder} segment={segment} setSegment={setSegment} />
          </WithWithdraw>
        ) : state.phase === "welcome" ? (
          <Flow state={state} api={api} onStarted={onStarted} />
        ) : state.phase === "accommodation_pending" ? (
          <HelpSent state={state} api={api} />
        ) : state.phase === "finish" ? (
          <FinishNow api={api} />
        ) : state.phase === "completed" ? (
          <Completed state={state} api={api} recorder={recorder} />
        ) : (
          <>
            <Closed state={state} />
            {state.reschedule && <div className="mt-5"><PickTime state={state} api={api} open /></div>}
          </>
        )}
      </main>
      <footer className="mx-auto w-full max-w-5xl px-4 pb-8 text-center text-xs text-uk-muted">
        Questions? {state.hrEmail ? <a className="underline" href={`mailto:${state.hrEmail}`}>{state.hrEmail}</a> : "Reply to your invitation email."}
      </footer>
    </div>
  );
}

/** "Changed your mind? Withdraw consent" under the interview, and the withdraw screen in its place. */
function WithWithdraw({ state, api, show, children }: { state: PortalState; api: Api; show: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <Withdraw api={api} onBack={() => setOpen(false)} after={state.phase === "completed"} />;
  return (
    <>
      {children}
      {show && state.consented && (
        <p className="mt-6 text-center text-xs text-uk-muted">
          Changed your mind?{" "}
          <button type="button" className="underline hover:text-uk-heading" onClick={() => setOpen(true)}>Withdraw consent</button>
        </p>
      )}
    </>
  );
}

// --- before the interview ----------------------------------------------------------------------------------

function StepBar({ step }: { step: number }) {
  const steps = ["Welcome", "Consent", "Device check", "Start"];
  return (
    <ol className="mb-5 flex gap-2" aria-label={`Step ${step + 1} of ${steps.length}`}>
      {steps.map((s, n) => (
        <li key={s} aria-current={n === step ? "step" : undefined} className="flex-1">
          <span className={`block h-1.5 rounded-full ${n <= step ? "bg-uk-blue" : "bg-uk-surface-2"}`} aria-hidden />
          <span className={`mt-1 block text-[11px] ${n === step ? "font-semibold text-uk-heading" : "text-uk-muted"}`}>
            {s}
            <span className="sr-only">{n < step ? " (done)" : n === step ? " (current step)" : ""}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Flow({ state, api, onStarted }: { state: PortalState; api: Api; onStarted: (r: ApiResult) => void }) {
  const textMode = state.mode === "text";
  const startedBefore = Boolean(state.startedAt);
  // Back in an interview under way (reload): with the camera and microphone still allowed, a short "Welcome back" step.
  const [checking, setChecking] = useState(startedBefore && !textMode);
  const [resumed, setResumed] = useState(false);
  const [screen, setScreen] = useState<Screen>(startedBefore ? (textMode ? "ready" : "device") : "welcome");
  const [beforeWithdraw, setBeforeWithdraw] = useState<Screen>("welcome");
  const flowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!checking) return;
    let live = true;
    void (async () => {
      const ok = await Promise.race([mediaAlreadyAllowed(), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
      if (!live) return;
      setResumed(ok);
      if (ok) setScreen("ready");
      setChecking(false);
    })();
    return () => {
      live = false;
    };
  }, [checking]);

  const consented = state.consented;
  const current: Screen = screen !== "welcome" && screen !== "help" && screen !== "withdraw" && !consented ? "consent" : screen === "device" && textMode ? "ready" : screen;
  useFocusHeading(flowRef, checking ? "checking" : `${current}${resumed ? ":back" : ""}`);
  // Each new step, once (QA #27: "opened but stuck at step X" for HR).
  const reported = useRef("");
  useEffect(() => {
    if (checking || current === "withdraw" || reported.current === current) return;
    reported.current = current;
    reportStep(current);
  }, [checking, current]);

  if (checking) {
    return (
      <div className="flex flex-col items-center gap-3 py-24 text-center" role="status" aria-live="polite">
        <Loader2 className="h-8 w-8 animate-spin text-uk-muted" />
        <p className="text-sm text-uk-muted">Loading your interview…</p>
      </div>
    );
  }

  const step = { welcome: 0, consent: 1, device: 2, ready: 3, help: -1, withdraw: -1 }[current];

  let body: ReactNode;
  if (current === "help") body = <NeedHelp state={state} api={api} onBack={() => setScreen("welcome")} />;
  else if (current === "withdraw") body = <Withdraw api={api} onBack={() => setScreen(beforeWithdraw)} />;
  else if (current === "welcome") body = <Welcome state={state} api={api} onNext={() => setScreen(consented ? (textMode ? "ready" : "device") : "consent")} onNeedHelp={() => setScreen("help")} />;
  else if (current === "consent") body = <Consent state={state} api={api} onBack={() => setScreen("welcome")} onNeedHelp={() => setScreen("help")} onDone={() => setScreen(textMode ? "ready" : "device")} />;
  else if (current === "device") body = <DeviceCheck state={state} api={api} onNeedHelp={() => setScreen("help")} onReady={() => setScreen("ready")} />;
  else
    body = (
      <Ready
        state={state}
        api={api}
        resumed={resumed && !textMode}
        onBack={() => {
          setResumed(false);
          setScreen("device");
        }}
        onStarted={onStarted}
      />
    );

  return (
    <div ref={flowRef} className="mx-auto max-w-3xl">
      {step >= 0 && <StepBar step={step} />}
      {textMode && current === "welcome" && (
        <div className="mb-4"><Notice tone="ok" title="Text-only interview">Our HR team has set up this interview so you can answer in writing, without a camera or microphone.</Notice></div>
      )}
      {body}
      {consented && current !== "withdraw" && (
        <p className="mt-6 text-center text-xs text-uk-muted">
          Changed your mind?{" "}
          <button type="button" className="underline hover:text-uk-heading" onClick={() => { setBeforeWithdraw(current); setScreen("withdraw"); }}>Withdraw consent</button>
        </p>
      )}
    </div>
  );
}

function Welcome({ state, api, onNext, onNeedHelp }: { state: PortalState; api: Api; onNext: () => void; onNeedHelp: () => void }) {
  const hard = state.hardMinutes;
  const facts: [typeof Clock, string, ReactNode][] = [
    [Clock, "Length", hard ? `You will have ${hard} minutes` : `About ${state.durationMinutes} minutes`],
    [ListChecks, "Questions", `About ${state.questionCount} questions${state.mcq ? `, plus a ${state.mcq.minutes}-minute multiple-choice test (${state.mcq.count} questions)` : ""}`],
    [CalendarClock, "Take it before", <Deadline key="deadline" iso={state.closesAt} tz={state.companyTimeZone} />],
    [Video, "You need", state.mode === "text" ? "A computer with a keyboard (text-only interview)" : "Laptop or desktop, camera, microphone, Chrome or Edge"],
  ];
  return (
    <section className={card}>
      <p className="text-sm font-medium text-uk-blue">AI interview invitation</p>
      <h1 className="mt-1 font-heading text-2xl font-bold text-uk-heading">Hello {state.candidateName.split(" ")[0]},</h1>
      <p className="mt-2 text-uk-body">
        Thank you for applying for <strong className="text-uk-heading">{state.position}</strong> at {state.company}. This is the first round of our selection process: a short interview with our AI interviewer. It asks one question at a time and you answer by speaking, like a video call.
      </p>
      <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-uk-blue/8 px-3 py-1 text-sm text-uk-heading" data-testid="language-note">
        <MessagesSquare className="h-4 w-4" aria-hidden /> This interview is in {state.languageName}.
      </p>
      <dl className="mt-6 grid gap-3 sm:grid-cols-2">
        {facts.map(([Icon, label, value]) => (
          <div key={label} className="flex gap-3 rounded-xl bg-uk-surface-2 p-3">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-uk-blue" aria-hidden />
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-uk-muted">{label}</dt>
              <dd className="text-sm text-uk-heading">{value}</dd>
            </div>
          </div>
        ))}
      </dl>
      {hard && (
        <p className="mt-3 text-sm text-uk-body" data-testid="hard-limit-note">
          <strong className="text-uk-heading">You will have {hard} minutes.</strong> A timer shows the time left, and the interview ends by itself when the time is up. Your answers are saved as you go.
        </p>
      )}
      <ExtendDeadline state={state} api={api} />
      {state.sections.length > 0 && (
        <div className="mt-6">
          <h2 className="text-sm font-semibold text-uk-heading">The interview covers ({state.sections.length} sections)</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {state.sections.map((x) => (
              <li key={x.key} className="rounded-full bg-uk-surface-2 px-3 py-1 text-xs text-uk-body">{x.label}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6">
        <h2 className="text-sm font-semibold text-uk-heading">Before you start</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-uk-body">
          <li>Sit in a quiet, well-lit place where you will not be interrupted.</li>
          <li>Use a stable internet connection. If it drops, open this link again to continue.</li>
          <li>Take your time with each answer. Speak clearly; you can check the text of your answer before moving on.</li>
          <li>Please answer on your own, without help from other people.</li>
        </ul>
      </div>
      <div className="mt-6">
        <Notice title="Privacy">
          The interview is recorded (video and audio) and your answers are turned into text and assessed by AI against job-related criteria only. The result is a recommendation for our HR team; people make every hiring decision. You can read the details and choose on the next screen.
        </Notice>
      </div>
      {state.reschedule && <div className="mt-5"><PickTime state={state} api={api} /></div>}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" className={`${primary} px-6`} onClick={onNext}>
          Continue <ArrowRight className="h-4 w-4" />
        </button>
        <button type="button" className={linkButton} onClick={onNeedHelp}>I need another way to take this interview</button>
      </div>
    </section>
  );
}

function Consent({ state, api, onDone, onNeedHelp, onBack }: { state: PortalState; api: Api; onDone: () => void; onNeedHelp: () => void; onBack: () => void }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const all = state.consentItems.every((c) => checked[c.key]);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    const res = await api("consent", { items: state.consentItems.filter((c) => checked[c.key]).map((c) => c.key) });
    setBusy(false);
    if (res.ok && res.state?.consented) onDone();
    else setError(res.message ?? "Something went wrong. Please try again.");
  };
  return (
    <section className={card}>
      <h1 className="font-heading text-xl font-bold text-uk-heading">Recording and privacy</h1>
      <p className="mt-2 text-sm text-uk-body">To be fair to every candidate, the interview is recorded and assessed in the same way for everyone applying for this role. Please read and tick each item.</p>
      <fieldset className="mt-5 space-y-3">
        <legend className="sr-only">I agree to:</legend>
        {state.consentItems.map((c) => (
          <label key={c.key} className="flex items-start gap-3 rounded-xl border border-uk-line p-3 text-sm text-uk-body hover:bg-uk-surface-2">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={!!checked[c.key]} onChange={(e) => setChecked((x) => ({ ...x, [c.key]: e.target.checked }))} />
            <span>{c.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="mt-5 space-y-2 text-sm text-uk-body">
        <p><strong className="text-uk-heading">How it is used.</strong> Only your answers are assessed, against the job&apos;s requirements. Your appearance, voice, accent, age, gender or other personal characteristics are never assessed, and the AI does not read emotions from your face or voice. Technical problems or transcription mistakes do not count against you.</p>
        <p>
          <strong className="text-uk-heading">Who sees it.</strong> Only {state.company}&apos;s HR team and the people interviewing for this role. The AI service (Anthropic&apos;s Claude) processes the text of your answers to write the questions and the assessment; if you speak your answers,{" "}
          {state.speechProvider === "deepgram" ? "a speech-to-text service (Deepgram) receives the audio only to turn it into text, under its own privacy terms" : "your browser's speech service (Google for Chrome, Microsoft for Edge) turns the audio into text"}. You can type instead.
        </p>
        <p><strong className="text-uk-heading">How long it is kept.</strong> {state.retentionDays > 0 ? `The recording, transcript and report are kept for up to ${state.retentionDays} days, then deleted.` : "The recording, transcript and report are kept securely until you or our HR team ask for them to be deleted."}</p>
        <p><strong className="text-uk-heading">Your choice.</strong> You can withdraw your consent at any time from this page or by replying to the invitation email; the interview then closes and we will contact you about other options. You can also ask us for a copy or deletion of your data at {state.hrEmail || "our HR email"}.</p>
      </div>
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" className={secondary} onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>
        <button type="button" className={`${primary} px-6`} disabled={!all || busy} onClick={() => void submit()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} I agree, continue
        </button>
        <button type="button" className={linkButton} onClick={onNeedHelp}>I can&apos;t agree / I need another way</button>
      </div>
      {!all && <p className="mt-2 text-xs text-uk-muted">Tick every item to continue.</p>}
    </section>
  );
}

function PermissionHelp() {
  return (
    <ol className="mt-2 list-decimal space-y-1 pl-5">
      <li>Click the camera / lock symbol at the left of the address bar (or in its right corner).</li>
      <li>Set <strong>Camera</strong> and <strong>Microphone</strong> to <strong>Allow</strong>.</li>
      <li>Click <strong>Try again</strong> below (or reload this page).</li>
      <li>Still blocked? Check your computer&apos;s privacy settings: Windows: Settings → Privacy &amp; security → Camera / Microphone → allow your browser. Mac: System Settings → Privacy &amp; Security → Camera / Microphone.</li>
    </ol>
  );
}

const MEDIA_ERRORS: Record<string, [string, boolean]> = {
  NotAllowedError: ["Camera or microphone access was blocked", true],
  SecurityError: ["Camera or microphone access was blocked", true],
  NotFoundError: ["No camera or microphone was found. Connect one (or use a laptop with a built-in camera) and try again.", false],
  OverconstrainedError: ["Your camera could not be used with the needed settings. Try another camera.", false],
  NotReadableError: ["Your camera or microphone is being used by another app (Zoom, Teams, Meet…). Close that app and try again.", false],
  AbortError: ["Your camera or microphone could not be started. Close other apps using it and try again.", false],
};

const browserName = () => {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "Microsoft Edge";
  if (/OPR\//.test(ua)) return "Opera";
  if (/Chrome\//.test(ua)) return "Google Chrome";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Safari\//.test(ua)) return "Safari";
  return "Unknown browser";
};

function DeviceCheck({ state, api, onReady, onNeedHelp }: { state: PortalState; api: Api; onReady: () => void; onNeedHelp: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<"idle" | "asking" | "live" | "error">("idle");
  const [error, setError] = useState<{ text: string; permission: boolean } | null>(null);
  const [camera, setCamera] = useState(false);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);
  const [net, setNet] = useState<{ ok: boolean; ms: number | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  // Why this browser can't run the interview ("" = it can): shown to the candidate and reported to HR.
  const unsupported = useBrowser(() => (!window.isSecureContext ? "not-secure" : !navigator.mediaDevices?.getUserMedia ? "no-camera-api" : !pickMime() ? "no-recorder" : ""), "");
  const supported = !unsupported;
  const secure = unsupported !== "not-secure";
  const [slowPermission, setSlowPermission] = useState(false);
  const [quietMic, setQuietMic] = useState(false);
  const [noPicture, setNoPicture] = useState(false);
  const speech = useBrowser(() => (state.speechProvider === "deepgram" && streamingSupported()) || speechInputSupported("browser"), true);
  const mounted = useRef(true);
  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  // Connection: time a request to our server; tried again every 5 seconds while it fails, so a
  // single slow or failed request never leaves Continue switched off for good (QA #27).
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const t0 = performance.now();
      void call("state").then((r) => {
        if (!live) return;
        setNet({ ok: r.ok, ms: r.ok ? Math.round(performance.now() - t0) : null });
        if (!r.ok) timer = setTimeout(check, 5000);
      });
    };
    check();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Problems that stop the check, reported once each to HR (QA #27: "opened but stuck at step X").
  const noted = useRef(new Set<string>());
  const note = useCallback((text: string) => {
    if (noted.current.has(text)) return;
    noted.current.add(text);
    reportStep("device", text);
  }, []);
  useEffect(() => {
    if (unsupported) note(`Browser can't run the interview (${unsupported === "not-secure" ? "page not on https" : unsupported === "no-camera-api" ? "no camera access in this browser" : "this browser can't record video"}; ${browserName()})`);
  }, [unsupported, note]);
  // Waiting for the permission prompt for a long time: point at it.
  useEffect(() => {
    if (phase !== "asking") return;
    const t = setTimeout(() => {
      setSlowPermission(true);
      note("Waited more than 20 seconds for camera / microphone permission");
    }, 20_000);
    return () => {
      clearTimeout(t);
      setSlowPermission(false);
    };
  }, [phase, note]);

  const report = (body: Record<string, unknown>) => api("device_check", { ...body, speech, browser: browserName() }).then((r) => (r.ok ? r : null));
  const okReport = useRef<Promise<ApiResult | null> | null>(null);
  const asking = useRef(false);
  const start = async () => {
    if (asking.current) return;
    asking.current = true;
    stop();
    setPhase("asking");
    setError(null);
    setCamera(false);
    setHeard(false);
    okReport.current = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }, audio: { echoCancellation: true, noiseSuppression: true } });
      if (!mounted.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      setPhase("live");
      stream.getTracks().forEach((t) =>
        t.addEventListener("ended", () => {
          setError({ text: `Your ${t.kind === "video" ? "camera" : "microphone"} was switched off or disconnected.`, permission: false });
          setPhase("error");
        })
      );
    } catch (err) {
      const e = err as { name?: string; message?: string };
      const [text, permission] = MEDIA_ERRORS[e.name ?? ""] ?? [`Your camera or microphone could not be started (${e.message || e.name || "unknown error"}).`, false];
      setError({ text, permission });
      setPhase("error");
      void report({ camera: false, microphone: false, error: `${e.name || "Error"}: ${text}` });
      note(`${e.name || "Error"}: ${text}`);
    } finally {
      asking.current = false;
    }
  };

  // Camera preview and the microphone level meter.
  useEffect(() => {
    if (phase !== "live" || !streamRef.current) return;
    const stream = streamRef.current;
    const video = videoRef.current;
    if (video) {
      video.srcObject = stream;
      // Some browsers (Safari, some phones) report the picture size only once it plays or resizes.
      const seen = () => {
        if (video.videoWidth > 0 && stream.getVideoTracks()[0]?.readyState === "live") setCamera(true);
      };
      video.onloadedmetadata = () => {
        void video.play().catch(() => {});
        seen();
      };
      video.onplaying = seen;
      video.onresize = seen;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    // Created after the permission prompt, so some browsers start it paused: the level would stay at
    // zero and Continue would never switch on. Resume it now and on the next tap (QA #27).
    const resume = () => void ctx.resume?.().catch(() => {});
    resume();
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    // "Heard" = about 0.2 s of sound in total; quiet time slowly takes it back, so a click does not count.
    let loudMs = 0;
    let last = performance.now();
    const tick = () => {
      const t = performance.now();
      const dt = Math.min(100, t - last);
      last = t;
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let k = 0; k < data.length; k++) sum += ((data[k] - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / data.length);
      setLevel(Math.min(1, rms * 6));
      // A quiet laptop microphone (with noise suppression) rarely goes above 0.04: 0.02 is normal speech there.
      loudMs = rms > 0.02 ? loudMs + dt : Math.max(0, loudMs - dt * 0.05);
      if (loudMs >= 200) setHeard(true);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      void ctx.close().catch(() => {});
    };
  }, [phase]);

  // Live for a while without a picture, or without hearing the candidate: say what to do (instead
  // of a Continue button that silently stays off), and tell HR.
  useEffect(() => {
    if (phase !== "live") return;
    const t = setTimeout(() => {
      if (!camera) {
        setNoPicture(true);
        note("Camera allowed but no picture after 12 seconds");
      }
      if (!heard) {
        setQuietMic(true);
        note("Microphone allowed but no voice heard after 12 seconds");
      }
    }, 12_000);
    return () => {
      clearTimeout(t);
      setQuietMic(false);
      setNoPicture(false);
    };
  }, [phase, camera, heard, note]);

  const ok = phase === "live" && camera && heard;
  // The successful check must be saved before the interview can start (the server checks it).
  useEffect(() => {
    if (ok && !okReport.current) okReport.current = report({ camera: true, microphone: true });
  });

  const item = (good: boolean, label: string, pending: boolean) => (
    <li className="flex items-center gap-2 text-sm">
      {good ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : pending ? <Loader2 className="h-4 w-4 animate-spin text-uk-muted" /> : <CircleAlert className="h-4 w-4 text-amber-600" />}
      <span className={good ? "text-uk-heading" : "text-uk-body"}>{label}</span>
    </li>
  );

  if (!supported) {
    return (
      <section className={card}>
        <h1 className="font-heading text-xl font-bold text-uk-heading">This browser can&apos;t run the interview</h1>
        <div className="mt-4">
          <Notice tone="warn">
            {secure ? (
              unsupported === "no-recorder" ? <>This browser can&apos;t record video. </> : <>This browser doesn&apos;t let web pages use the camera. </>
            ) : (
              <>This page was opened over an insecure (http) connection, where browsers block the camera and microphone. Open the link exactly as it is in your email (it starts with https://). </>
            )}
            Please open your invitation link in the latest <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> on a laptop or desktop computer (on a phone: Chrome on Android, or Safari on an up-to-date iPhone). Opened it inside an app (Gmail, WhatsApp, LinkedIn)? Choose &quot;Open in browser&quot; first.
          </Notice>
        </div>
        <button type="button" className={`${linkButton} mt-5`} onClick={onNeedHelp}>I can&apos;t use another browser or device</button>
      </section>
    );
  }

  return (
    <section className={card}>
      <h1 className="font-heading text-xl font-bold text-uk-heading">Check your camera and microphone</h1>
      <p className="mt-1 text-sm text-uk-body">The interview can only start when both work. Your browser will ask for permission: choose <strong>Allow</strong>. Nothing is recorded during this check.</p>
      <div className="mt-5 grid gap-5 md:grid-cols-[1.4fr_1fr]">
        <div className="relative aspect-video overflow-hidden rounded-xl bg-black/80">
          {phase === "live" ? (
            <video ref={videoRef} muted playsInline autoPlay className="h-full w-full -scale-x-100 object-cover" aria-label="Your camera preview" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-white/70">
              {phase === "asking" ? <Loader2 className="h-9 w-9 animate-spin" /> : <Camera className="h-9 w-9" />}
              <span className="text-sm">{phase === "asking" ? "Waiting for permission…" : "Camera preview"}</span>
            </div>
          )}
        </div>
        <div>
          <ul className="space-y-2">
            {item(camera, camera ? "Camera works" : "Camera", phase === "asking" || (phase === "live" && !camera))}
            {item(heard, heard ? "Microphone works" : phase === "live" ? "Microphone: say a few words…" : "Microphone", phase === "live" && !heard)}
            {item(!!net?.ok, net ? (net.ok ? `Connection OK${(net.ms ?? 0) > 1500 ? " (slow)" : ""}` : "No connection to our server") : "Checking connection…", !net)}
            {item(speech, speech ? "Speech-to-text available" : "Speech-to-text not available: you will type your answers", false)}
          </ul>
          {phase === "live" && (
            <div className="mt-4">
              <span className="text-xs font-medium text-uk-muted">Microphone level</span>
              <div className="mt-1 h-3 overflow-hidden rounded-full bg-uk-surface-2" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
                <div className={`h-full rounded-full transition-[width] duration-75 ${heard ? "bg-emerald-500" : "bg-uk-blue"}`} style={{ width: `${Math.round(level * 100)}%` }} />
              </div>
            </div>
          )}
          {net && !net.ok && <p className="mt-3 text-xs text-red-600">Check your internet connection before you start.</p>}
          {net?.ok && (net.ms ?? 0) > 1500 && <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">Your connection is slow. If you can, move closer to your Wi-Fi router or use a wired connection.</p>}
        </div>
      </div>
      {error && (
        <div className="mt-5">
          <Notice tone="error" title={error.text}>{error.permission ? <PermissionHelp /> : null}</Notice>
        </div>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {phase !== "live" && (
          <button type="button" className={`${primary} px-6`} disabled={phase === "asking"} onClick={() => void start()}>
            {phase === "error" ? <RefreshCw className="h-4 w-4" /> : <Camera className="h-4 w-4" />} {phase === "error" ? "Try again" : "Allow camera and microphone"}
          </button>
        )}
        {phase === "live" && (
          <button
            type="button"
            className={`${primary} px-6`}
            disabled={!ok || !net?.ok || saving}
            onClick={async () => {
              setSaving(true);
              setSaveError("");
              let saved = await (okReport.current ?? Promise.resolve(null));
              if (!saved) saved = await (okReport.current = report({ camera: true, microphone: true }));
              setSaving(false);
              if (!saved) {
                setSaveError("We could not save your device check. Check your internet connection and press Continue again.");
                return;
              }
              stop();
              onReady();
            }}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Continue <ArrowRight className="h-4 w-4" />
          </button>
        )}
        <button type="button" className={linkButton} onClick={onNeedHelp}>I can&apos;t use a camera or microphone</button>
      </div>
      {saveError && <div className="mt-4"><Notice tone="error">{saveError}</Notice></div>}
      {slowPermission && phase === "asking" && (
        <div className="mt-4">
          <Notice tone="warn" title="Waiting for your permission">
            Your browser shows a small box near the address bar asking to use your camera and microphone: choose <strong>Allow</strong>. Don&apos;t see it? Click the camera or lock symbol in the address bar, allow both, then reload this page.
          </Notice>
        </div>
      )}
      {phase === "live" && noPicture && !camera && (
        <div className="mt-4">
          <Notice tone="warn" title="We can't see a picture from your camera">
            Check that the camera isn&apos;t covered or switched off (some laptops have a key or slider for it) and that no other app (Zoom, Teams, Meet) is using it. Then press Try again.
          </Notice>
          <button type="button" className={`${secondary} mt-3`} onClick={() => void start()}><RefreshCw className="h-4 w-4" /> Try again</button>
        </div>
      )}
      {phase === "live" && quietMic && !heard && (
        <div className="mt-4">
          <Notice tone="warn" title="We can't hear you yet">
            Speak normally for a few seconds and watch the microphone level. If it doesn&apos;t move: check that the microphone isn&apos;t muted (a key on many laptops), that a headset is plugged in properly, and that the right microphone is chosen in your browser&apos;s settings (the camera symbol in the address bar). Then press Try again.
          </Notice>
          {!noPicture && <button type="button" className={`${secondary} mt-3`} onClick={() => void start()}><RefreshCw className="h-4 w-4" /> Try again</button>}
        </div>
      )}
      {phase === "live" && ok && net && !net.ok && <p className="mt-2 text-xs text-uk-muted">Continue is enabled once the connection to our server works again (checked every few seconds).</p>}
      {phase === "live" && !ok && <p className="mt-2 text-xs text-uk-muted">Continue is enabled once your camera shows a picture and we hear your voice.</p>}
    </section>
  );
}

function Rules({ state }: { state: PortalState }) {
  const fullscreen = useBrowser(canFullscreen, false);
  const items = [
    "Answer in your own words. Copying, pasting and dropping text are turned off.",
    "Stay on this page until you finish. Switching tabs or windows is noted for the hiring team.",
    ...(fullscreen ? ["The interview runs in full screen. Leaving full screen is noted."] : []),
    ...(state.mode !== "text" ? ["Be alone, with your face visible to the camera. Keep your camera and microphone on."] : []),
    "Use one screen only; close other apps, notes and other people's help.",
    "Take your time: there are no trick questions, and small speech-to-text mistakes never count against you.",
  ];
  return (
    <div className="mt-4 rounded-xl border border-uk-line bg-uk-surface-2 p-4" data-testid="interview-rules">
      <p className="text-sm font-semibold text-uk-heading">Interview rules</p>
      <ul className="mt-2 space-y-1.5 text-sm text-uk-body">
        {items.map((t) => (
          <li key={t} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> <span>{t}</span></li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-uk-muted">These rules keep the interview fair for everyone. Anything unusual is only noted for a person on the hiring team to look at: nothing is decided automatically against you.</p>
    </div>
  );
}

function Ready({ state, api, resumed, onBack, onStarted }: { state: PortalState; api: Api; resumed: boolean; onBack: () => void; onStarted: (r: ApiResult) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agreed, setAgreed] = useState(Boolean(state.startedAt));
  const begin = async () => {
    if (busy) return;
    // Full screen must be asked for straight from the click (browsers allow it only then).
    if (canFullscreen() && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
    setBusy(true);
    setError("");
    const res = await api("start");
    setBusy(false);
    if (res.ok && res.state && ROOM_PHASES.includes(res.state.phase)) onStarted(res);
    else if (!res.ok) setError(res.message ?? "Something went wrong. Please try again.");
  };
  if (resumed) {
    return (
      <section className={card}>
        <h1 className="font-heading text-xl font-bold text-uk-heading">Welcome back</h1>
        <p className="mt-2 text-sm text-uk-body">You&apos;re ready to continue where you stopped. Your answers so far are saved, and your camera and microphone are still allowed, so you can go straight back in.</p>
        {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className={`${primary} px-6`} disabled={busy} onClick={() => void begin()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} Continue interview
          </button>
          <button type="button" className={secondary} onClick={onBack}><Camera className="h-4 w-4" /> Check camera and microphone first</button>
        </div>
      </section>
    );
  }
  const hard = state.hardMinutes;
  return (
    <section className={card}>
      <h1 className="font-heading text-xl font-bold text-uk-heading">You&apos;re ready</h1>
      <p className="mt-2 text-sm text-uk-body">
        {state.mode === "text"
          ? "Questions will appear on screen one at a time; type your answer and continue."
          : "When you start, recording begins. The AI interviewer will greet you and ask one question at a time. Answer out loud; the text of your answer appears on screen so you can check it."}{" "}
        {hard ? `You will have ${hard} minutes; the interview ends by itself when the time is up.` : `Allow about ${state.durationMinutes} minutes.`}
      </p>
      {state.startsLeft <= 1 && !state.startedAt && (
        <div className="mt-4"><Notice tone="warn">You can start this interview once. If your connection drops, open the link again to continue where you were.</Notice></div>
      )}
      {!state.startedAt && <ExtendDeadline state={state} api={api} />}
      <Rules state={state} />
      {!state.startedAt && (
        <label htmlFor="agree-rules" className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-uk-heading">
          <input id="agree-rules" type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>I have read the rules and I will answer on my own.</span>
        </label>
      )}
      {state.practice && !state.startedAt && (
        <Practice
          question={state.practiceQuestion}
          speechLang={state.speechLang}
          provider={state.speechProvider}
          textMode={state.mode === "text"}
          canStart={!busy}
          starting={busy}
          onStart={() => (agreed ? void begin() : setError("Please tick that you have read the interview rules first."))}
          notReadyHint=""
        />
      )}
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-6 flex flex-wrap gap-3">
        {state.mode !== "text" && <button type="button" className={secondary} onClick={onBack}><ArrowLeft className="h-4 w-4" /> Check devices again</button>}
        <button type="button" className={`${primary} px-6`} disabled={busy || !agreed} onClick={() => void begin()} title={agreed ? undefined : "Please tick that you have read the rules first"}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />} {state.startedAt ? "Continue interview" : "Start interview"}
        </button>
      </div>
    </section>
  );
}

function NeedHelp({ state, api, onBack }: { state: PortalState; api: Api; onBack: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    const res = await api("accommodation", { reason });
    setBusy(false);
    if (!res.ok) setError(res.message ?? "Something went wrong. Please try again.");
  };
  return (
    <section className={card}>
      <h1 className="font-heading text-xl font-bold text-uk-heading">Another way to take the interview</h1>
      <p className="mt-2 text-sm text-uk-body">If you can&apos;t use a camera or microphone (for example because of a disability, a technical limitation or your device), tell us what you need. Our HR team will arrange an alternative, such as answering in writing. This will not count against you.</p>
      <label htmlFor="need" className="mt-5 block text-sm font-medium text-uk-heading">What would help you?</label>
      <textarea id="need" rows={4} maxLength={ACCOMMODATION_NOTE_MAX} className={`${input} mt-1`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I have a hearing impairment and would prefer to answer in writing." />
      <p className="mt-1 text-xs text-uk-muted">You don&apos;t need to share medical details. {reason.length}/{ACCOMMODATION_NOTE_MAX}</p>
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" className={secondary} onClick={onBack}><ArrowLeft className="h-4 w-4" /> Back</button>
        <button type="button" className={`${primary} px-6`} disabled={busy || reason.trim().length < 5} onClick={() => void send()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send to HR
        </button>
      </div>
      <p className="mt-4 text-xs text-uk-muted">You can also simply reply to your invitation email{state.hrEmail ? ` or write to ${state.hrEmail}` : ""}.</p>
    </section>
  );
}

function HelpSent({ state, api }: { state: PortalState; api: Api }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto max-w-3xl">
      <Message icon={MailCheck} title="Your request has been sent">
        <p>Thank you. Our HR team will reply by email. You can close this page; your link keeps working until <Deadline iso={state.closesAt} tz={state.companyTimeZone} />.</p>
        <button
          type="button"
          className="mt-4 text-sm font-medium text-uk-heading underline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await api("accommodation_cancel");
            setBusy(false);
          }}
        >
          I can use a camera and microphone after all
        </button>
      </Message>
    </div>
  );
}

function Withdraw({ api, onBack, after = false }: { api: Api; onBack: () => void; after?: boolean }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    setBusy(true);
    setError("");
    const res = await api("withdraw", { reason });
    setBusy(false);
    if (!res.ok) setError(res.message ?? "Something went wrong. Please try again.");
  };
  return (
    <section className={`${card} mx-auto max-w-3xl`}>
      <h1 className="font-heading text-xl font-bold text-uk-heading">Withdraw your consent</h1>
      <p className="mt-2 text-sm text-uk-body">
        {after
          ? "Your recording, the transcript of your answers, your test answers and the AI report are deleted. Our HR team will be told and may contact you about other options. Your application itself stays with us."
          : "The AI interview closes, nothing more is recorded and any recording is deleted. Our HR team will be told and may contact you about other options. Your application itself stays with us."}
      </p>
      <label htmlFor="why" className="mt-5 block text-sm font-medium text-uk-heading">Reason (optional)</label>
      <textarea id="why" rows={3} maxLength={500} className={`${input} mt-1`} value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" className={secondary} onClick={onBack}>Keep my consent</button>
        <button type="button" className={danger} disabled={busy} onClick={() => void send()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />} Withdraw consent
        </button>
      </div>
    </section>
  );
}

// --- after the interview --------------------------------------------------------------------------------

/** Everything was answered but the interview was not completed yet (the page closed in between): complete it now. */
function FinishNow({ api }: { api: Api }) {
  const tries = useRef(0);
  useEffect(() => {
    let live = true;
    const go = async () => {
      const r = await api("finish");
      if (live && !r.ok && tries.current++ < 10) setTimeout(() => void go(), 3000);
    };
    void go();
    return () => {
      live = false;
    };
  }, [api]);
  return (
    <section className={`${card} mx-auto max-w-3xl text-center`}>
      <Loader2 className="mx-auto h-9 w-9 animate-spin text-uk-blue" aria-hidden />
      <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">Saving your interview…</h1>
      <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted" role="status">You have answered every question. Please keep this page open for a moment.</p>
    </section>
  );
}

/**
 * The interview is completed, but this browser may still hold recording pieces
 * from a tab that was closed too early: they upload first (the server accepts
 * them for a few hours), then the thank-you.
 */
function Completed({ state, api, recorder }: { state: PortalState; api: Api; recorder: ReturnType<typeof useRecorder> }) {
  const [withdrawing, setWithdrawing] = useState(false);
  const { leftover, pending } = recorder.status;
  const uploading = state.mode !== "text" && leftover > 0 && pending > 0;
  useEffect(() => {
    if (!uploading) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);
  if (uploading) {
    const pct = Math.round(((leftover - pending) / leftover) * 100);
    return (
      <section className={`${card} mx-auto max-w-3xl text-center`}>
        <Loader2 className="mx-auto h-9 w-9 animate-spin text-uk-blue" aria-hidden />
        <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">Finishing the upload of your recording…</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted">
          Please keep this page open. {pending > 0 ? `${pending} part${pending > 1 ? "s" : ""} still to upload.` : "Almost done."}
          {recorder.status.failed && " If your internet connection is down, it continues by itself when you are back online."}
        </p>
        <div className="mx-auto mt-4 h-2 max-w-xs overflow-hidden rounded-full bg-uk-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
          <div className="h-full rounded-full bg-uk-blue transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      </section>
    );
  }
  if (withdrawing) return <Withdraw api={api} after onBack={() => setWithdrawing(false)} />;
  return (
    <div className="mx-auto max-w-3xl">
      <Message icon={CheckCircle2} title="Interview completed">
        <p>You have already completed this interview. Thank you! Our HR team will be in touch.</p>
      </Message>
      <p className="mt-6 text-center text-xs text-uk-muted">
        Changed your mind?{" "}
        <button type="button" className="underline hover:text-uk-heading" onClick={() => setWithdrawing(true)}>Withdraw consent and delete my interview data</button>
      </p>
    </div>
  );
}

function Closed({ state }: { state: PortalState }) {
  const startsOpts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  // The viewer's own time in the browser; company time in the server render (no hydration mismatch).
  const startsText = useBrowser(
    () => (state.startsAt ? new Date(state.startsAt).toLocaleString(undefined, { ...startsOpts, timeZoneName: "short" }) : ""),
    companyTime(state.startsAt, state.companyTimeZone, startsOpts),
  );
  // GrowthValley's closed texts (CLOSED_TEXT); "Interview paused" when every start is used.
  const content: Record<string, { title: string; text: string; note?: string }> = {
    too_early: { title: "Your interview hasn't opened yet", text: `It starts ${startsText}. Please come back a few minutes before then, using the same link.` },
    closed: { title: "This interview is closed", text: "The time to take this interview has ended. If you still wish to be considered, please reply to the invitation email." },
    cancelled: { title: "This interview is closed", text: "This interview has been cancelled. Our HR team will contact you about the next steps." },
    withdrawn: { title: "This interview is closed", text: "You withdrew your consent for this interview, so it is closed. Reply to the invitation email if you change your mind." },
    other_device: { title: "This interview is open in another browser", text: `For security, an interview continues in the browser it started in. Please go back to that browser, or write to ${state.hrEmail} to unlock it.` },
    resume_limit: {
      title: "Interview paused",
      text: "You have used every start allowed for this interview. Our HR team has been told; please reply to the invitation email if you would like to continue.",
      note: "Your answers so far are saved and our HR team can see them.",
    },
    invalid: { title: "This link does not work", text: "This interview link is not valid or has been replaced by a newer one. Please use the link from your latest invitation email." },
  };
  const c = content[state.phase] ?? content.invalid;
  return (
    <div className="mx-auto max-w-3xl">
      <Message icon={state.phase === "too_early" ? Clock : state.phase === "resume_limit" ? Hourglass : state.phase === "invalid" ? CircleAlert : Info} title={c.title}>
        {c.note ? (
          <>
            <p className="font-medium text-uk-heading">{c.text}</p>
            <p className="mt-2">{c.note}</p>
          </>
        ) : (
          <p>{c.text}</p>
        )}
      </Message>
    </div>
  );
}

// --- the candidate picks another time ------------------------------------------------------------------

/**
 * "Can't make this time?": the times HR's settings allow, in the candidate's
 * own time zone. Choosing one moves the interview; the page then opens the new
 * link (also emailed), and the old link stops working.
 */
function PickTime({ state, api, open = false }: { state: PortalState; api: Api; open?: boolean }) {
  const r = state.reschedule!;
  const [show, setShow] = useState(open);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slotOpts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" };
  if (!show) {
    return (
      <button type="button" className="text-sm text-uk-blue hover:underline" onClick={() => setShow(true)}>
        Can&apos;t make this time? Pick another one
      </button>
    );
  }
  return (
    <section className={`${card} mx-auto max-w-3xl ${open ? "" : "!p-4"}`} aria-labelledby="pick-time">
      <h2 id="pick-time" className="font-heading text-base font-semibold text-uk-heading">Pick another time</h2>
      <p className="mt-1 text-sm text-uk-muted">
        Times are in your time zone ({r.timeZone}). You can do this {r.left === 1 ? "once more" : `${r.left} more times`}. We&apos;ll email you the new link.
      </p>
      <fieldset className="mt-3 grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Available times</legend>
        {r.slots.map((s) => (
          <label key={s} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${chosen === s ? "border-uk-blue bg-uk-blue/5 text-uk-heading" : "border-uk-line text-uk-body hover:border-uk-blue/50"}`}>
            <input type="radio" name="slot" value={s} checked={chosen === s} onChange={() => setChosen(s)} className="accent-[var(--uk-blue)]" />
            <LocalTime iso={s} tz={r.timeZone} opts={slotOpts} />
          </label>
        ))}
      </fieldset>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      <button
        type="button"
        className={`${primary} mt-4`}
        disabled={!chosen || busy}
        onClick={async () => {
          setBusy(true);
          const res = await api("reschedule", { startsAt: chosen });
          if (res.ok && res.link) window.location.assign(res.link);
          else {
            setError(res.message ?? "Something went wrong. Please try again.");
            setBusy(false);
          }
        }}
      >
        {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Moving…</> : "Move my interview to this time"}
      </button>
    </section>
  );
}
