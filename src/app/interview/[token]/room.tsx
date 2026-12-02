"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlarmClock, ArrowUpRight, Bot, CheckCircle2, CircleAlert, Clock, Eye, Info, ListChecks, Loader2, RefreshCw, RotateCcw, Send, Timer, X } from "lucide-react";
import type { PortalState } from "@/lib/ai-interview/portal";
import { ANSWER_MAX, sectionNameOf } from "@/lib/ai-interview/types";
import { call, fetchVoice, retryable, sendFlag, serverTime, sleep, speechToken, type ApiResult } from "./client-api";
import { useFaceCheck, type FaceContext } from "./use-face-check";
import { useAttentionFlags, useFairPlay, useRoomNotice } from "./use-fair-play";
import type { useRecorder } from "./use-recorder";
import { useDictation, useVoice, VOICE_RATES } from "./use-speech";
import { linkButton, mmss, primary, readDraft, roomCard, useFocusHeading, writeDraft } from "./ui";

// The interview room (port of GrowthValley's Room.jsx, in Ukvalley's look):
// the AI interviewer asks one question at a time (spoken by the server's AI
// voice, else the browser's text-to-speech, and shown on screen); the
// candidate presses "Start speaking" and answers out loud (Deepgram or the
// browser's speech recognition writes it into the answer box, which they can
// correct) or types. Each answer is saved before the next question, so a
// dropped connection or reload continues where it stopped. Then the timed
// multiple-choice test (submitted automatically at 0:00) and the closing
// screen: the interview completes by itself with the last answer.

type Api = (action: string, body?: Record<string, unknown>) => Promise<ApiResult>;
type Recorder = ReturnType<typeof useRecorder>;

const STALL_MS = 3 * 60_000; // saving the recording with no progress this long: the candidate may leave
const KEEP_ALIVE_MS = 4 * 60_000;

// --- camera ----------------------------------------------------------------------------------------

type CameraState = "starting" | "on" | "lost" | "off";

function useCamera(enabled: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  const [state, setState] = useState<CameraState>(enabled ? "starting" : "off");
  const [lostKind, setLostKind] = useState<"" | "camera_lost" | "mic_lost" | "blocked">("");

  const open = useCallback(async (): Promise<MediaStream | null> => {
    if (!enabled) return null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }, audio: { echoCancellation: true, noiseSuppression: true } });
      if (!mounted.current) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = stream;
      stream.getTracks().forEach((t) =>
        t.addEventListener("ended", () => {
          if (streamRef.current !== stream) return;
          const kind = t.kind === "video" ? "camera_lost" : "mic_lost";
          setLostKind(kind);
          setState("lost");
          sendFlag(kind);
        })
      );
      if (videoRef.current) videoRef.current.srcObject = stream;
      setState("on");
      return stream;
    } catch (err) {
      setLostKind((err as { name?: string }).name === "NotAllowedError" ? "blocked" : "camera_lost");
      setState("lost");
      return null;
    }
  }, [enabled]);

  useEffect(() => {
    mounted.current = true;
    const t = setTimeout(() => void open(), 0);
    const streams = streamRef;
    return () => {
      clearTimeout(t);
      mounted.current = false;
      streams.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, [open]);
  useEffect(() => {
    if (state === "on" && videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  });
  const retry = useCallback(async () => {
    setState("starting");
    return open();
  }, [open]);
  const stopAll = useCallback(() => streamRef.current?.getTracks().forEach((t) => t.stop()), []);
  return { videoRef, streamRef, state, lostKind, retry, stopAll };
}

function Avatar({ speaking, thinking }: { speaking?: boolean; thinking?: boolean }) {
  return (
    <span className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-uk-blue/12 text-uk-blue ${speaking ? "ring-4 ring-uk-blue/30" : ""}`} aria-hidden>
      {thinking ? <Loader2 className="h-7 w-7 animate-spin" /> : <Bot className="h-7 w-7" />}
      {speaking && <span className="absolute inset-0 animate-ping rounded-full bg-uk-blue/15" />}
    </span>
  );
}

// --- the room --------------------------------------------------------------------------------------

export function Room({ state, api, recorder, segment, setSegment }: { state: PortalState; api: Api; recorder: Recorder; segment: number | null; setSegment: (n: number | null) => void }) {
  const textMode = state.mode === "text";
  const done = state.phase === "completed";
  const ready = ["interview", "test", "waiting", "finish"].includes(state.phase);
  const { videoRef: cameraVideoRef, streamRef: cameraStreamRef, state: cameraState, lostKind: cameraLostKind, retry: cameraRetry, stopAll: cameraStopAll } = useCamera(!textMode);
  const voice = useVoice(state.speechLang, textMode);
  const [notice, notify, closeNotice] = useRoomNotice();
  const [error, setError] = useState("");
  // Warnings count only once the questions are ready (waiting on "Preparing…" and switching tabs meanwhile is fine).
  const watching = ready && !done;
  useAttentionFlags(watching, notify);
  const fairPlay = useFairPlay(watching, notify);
  const [now, setNow] = useState(() => serverTime());
  useEffect(() => {
    const t = setInterval(() => setNow(serverTime()), 1000);
    return () => clearInterval(t);
  }, []);

  // Recording: while the interview runs and the camera works (written interviews are not recorded).
  const recording = recorder.status.recording;
  useEffect(() => {
    if (textMode || done || !ready || cameraState !== "on" || segment === null || recording) return;
    const s = cameraStreamRef.current;
    if (s) recorder.start(s, segment);
  }, [textMode, done, ready, cameraState, cameraStreamRef, segment, recording, recorder]);

  // The camera stopped: the recording part ends; turning it back on starts a new part.
  useEffect(() => {
    if (cameraState === "lost") setSegment(null);
  }, [cameraState, setSegment]);
  const [retrying, setRetrying] = useState(false);
  const cameraBack = async () => {
    setRetrying(true);
    const s = await cameraRetry();
    if (s) {
      const res = await api("segment");
      if (res.ok && typeof res.segment === "number") setSegment(res.segment);
    }
    setRetrying(false);
  };

  // The server's AI voice is mixed into the recording: wait (at most 5 s) for the recording before the first question is spoken.
  const serverVoice = state.voice === "server";
  const [recWaitOver, setRecWaitOver] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setRecWaitOver(true), 5000);
    return () => clearTimeout(t);
  }, [ready]);
  const voiceReady = textMode || !serverVoice || recWaitOver || recording;

  const q = state.phase === "interview" ? state.question : null;
  const qIndex = state.questionIndex ?? 0;
  const speakTurn = useCallback(
    (text: string, force = false) =>
      voice.speak(text, force, serverVoice ? `${q?.id}:${qIndex}` : null, serverVoice ? () => fetchVoice(qIndex) : null, `from question ${q?.number ?? qIndex + 1}`),
    [voice, serverVoice, q?.id, q?.number, qIndex]
  );
  // "Hear again": the server's clip for the first question starts with the greeting, so for that
  // one the question alone is said by the browser's voice; every other one replays the server's clip.
  const repeatTurn = () => {
    if (!q) return;
    voice.setMuted(false);
    if (serverVoice && qIndex === 0 && state.greeting) void voice.speak(q.text, true);
    else void speakTurn(q.text, true);
  };

  // Speak the greeting once, then each new question (follow-ups too).
  const spokenRef = useRef("");
  const greetedRef = useRef(false);
  useEffect(() => {
    if (!q || done || cameraState === "lost" || !voiceReady) return;
    if (spokenRef.current === q.id) return;
    spokenRef.current = q.id;
    // The server's voice says the greeting / "Next question." itself (the same words).
    const intro = qIndex === 0 && state.greeting && (serverVoice || !greetedRef.current) ? `${state.greeting} ` : "";
    greetedRef.current = true;
    void speakTurn(`${intro}${q.followUp ? "" : q.number > 1 ? "Next question. " : ""}${q.text}`);
  }, [q, qIndex, done, cameraState, voiceReady, state.greeting, serverVoice, speakTurn]);

  // Face check (in this browser only; warnings for HR).
  const faceCtx = useRef<FaceContext>({ answering: false, questionAt: -Infinity, inputAt: -Infinity });
  const [sending, setSending] = useState(false);
  useEffect(() => {
    faceCtx.current.number = q?.number;
    faceCtx.current.answering = !!q && !voice.speaking && !sending;
  });
  useEffect(() => {
    faceCtx.current.questionAt = performance.now();
  }, [q?.id]);
  const markInput = useCallback(() => {
    faceCtx.current.inputAt = performance.now();
  }, []);
  const face = useFaceCheck(cameraVideoRef, state.faceCheck && !textMode && ready && !done && cameraState === "on", faceCtx);

  // The end: stop the camera, finish the recording, say the closing words.
  const closedRef = useRef(false);
  useEffect(() => {
    if (!done || closedRef.current) return;
    closedRef.current = true;
    void recorder.stopNow().finally(() => cameraStopAll());
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (state.closing && !voice.muted) void voice.speak(state.closing);
  }, [done, recorder, cameraStopAll, state.closing, voice]);

  // Still here: tell the server every few minutes while the page is visible (a long answer is not a break).
  useEffect(() => {
    if (!ready || done) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void call("state").then((r) => {
        if (r.state && ["completed", "closed", "cancelled", "withdrawn"].includes(r.state.phase)) void api("state");
      });
    }, KEEP_ALIVE_MS);
    return () => clearInterval(t);
  }, [ready, done, api]);

  // Preparing the questions, or the AI deciding on a follow-up: ask again shortly. A failed
  // request (no connection, server error) does not change the state, so it is retried by `pollTries`.
  const [pollTries, setPollTries] = useState(0);
  useEffect(() => {
    if (state.phase !== "preparing" && state.phase !== "waiting") return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await api("state");
      if (live) setPollTries((n) => (r.state ? 0 : n + 1));
    }, pollTries > 0 ? Math.min(15_000, 2000 * pollTries) : state.phase === "waiting" ? 1500 : state.planFailed ? 8000 : 3000);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [state, api, pollTries]);

  // Everything answered but not completed yet (an earlier request failed): complete it now, retrying.
  const [finishTries, setFinishTries] = useState(0);
  useEffect(() => {
    if (state.phase !== "finish") return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await api("finish");
      if (live && (!r.ok || r.state?.phase === "finish")) setFinishTries((n) => n + 1);
    }, finishTries === 0 ? 400 : Math.min(15_000, 2000 * finishTries));
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [state, api, finishTries]);

  // Hard time limit (endsAt from the server, from the first question).
  const endsAtMs = state.endsAt ? Date.parse(state.endsAt) : NaN;
  const hardLeft = Number.isFinite(endsAtMs) ? endsAtMs - now : null;
  const timeUp = hardLeft !== null && hardLeft <= 0 && !done;
  const [timeUpTries, setTimeUpTries] = useState(0);
  useEffect(() => {
    if (!timeUp) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await api("state");
      if (live && r.state?.phase !== "completed") setTimeUpTries((n) => n + 1);
    }, timeUpTries === 0 ? 0 : Math.min(15_000, 2000 * timeUpTries));
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [timeUp, timeUpTries, api]);

  // Saving the recording after the end: "stalled" after STALL_MS without progress.
  const saving = !textMode && done && (recorder.status.pending > 0 || recording);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!saving) return;
    const t = setTimeout(() => setStalled(true), STALL_MS);
    return () => clearTimeout(t);
  }, [saving, recorder.status.uploaded]);

  // Focus moves to the heading of each new view (preparing → questions → test → done), as on GrowthValley.
  const rootRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    rootRef.current = document.getElementById("main");
  }, []);
  const view = done ? (saving ? "saving" : "done") : state.phase === "preparing" ? "preparing" : !textMode && cameraState === "lost" ? "paused" : `room-${state.phase === "test"}-${Boolean(state.test?.deadline)}`;
  useFocusHeading(rootRef, view);

  // --- screens ---
  if (done && saving) {
    if (stalled) {
      return (
        <section className={`${roomCard} text-center`} data-testid="saving-stalled">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />
          <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">Your interview answers are saved</h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted" role="status">
            The video recording is still uploading{recorder.status.pending ? ` (${recorder.status.pending} part${recorder.status.pending > 1 ? "s" : ""} left)` : ""}. We keep trying in the background while this page stays open.
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted">
            You may close this page: whatever is left is uploaded automatically the next time you open your interview link on this computer and browser.
          </p>
        </section>
      );
    }
    return (
      <section className={`${roomCard} text-center`}>
        <Loader2 className="mx-auto h-9 w-9 animate-spin text-uk-blue" aria-hidden />
        <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">Saving your interview…</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted" role="status">
          {recorder.status.pending ? `${recorder.status.pending} part${recorder.status.pending > 1 ? "s" : ""} of the recording still to upload.` : "Finishing the recording."} Please keep this page open.
          {recorder.status.failed && typeof navigator !== "undefined" && !navigator.onLine && " Your internet connection is down: it continues by itself when you are back online."}
        </p>
      </section>
    );
  }

  if (done) {
    return (
      <section className={`${roomCard} text-center`}>
        {state.endedBy === "time_limit" ? <AlarmClock className="mx-auto h-10 w-10 text-emerald-600" aria-hidden /> : <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />}
        <h1 className="mt-3 font-heading text-2xl font-bold text-uk-heading">Interview completed</h1>
        {state.endedBy === "time_limit" && <p className="mx-auto mt-2 max-w-md font-semibold text-uk-heading" data-testid="time-up">Time is up — your answers have been saved.</p>}
        <p className="mx-auto mt-2 max-w-md text-uk-body">{state.closing || "Thank you for your time. Our HR team will review your interview and get back to you."}</p>
        <p className="mx-auto mt-4 max-w-md text-sm text-uk-muted">Your answers have been saved. You can close this page.</p>
      </section>
    );
  }

  if (state.phase === "preparing") {
    return (
      <section className={`${roomCard} text-center`}>
        <span className="flex justify-center"><Avatar thinking={!state.planFailed} /></span>
        <h1 className="mt-4 font-heading text-xl font-bold text-uk-heading">{state.planFailed ? "One moment, please" : "Preparing your interview…"}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-uk-muted" role="status">
          {state.planFailed
            ? "We could not prepare your questions just now. We are trying again automatically; please keep this page open."
            : `The AI interviewer is preparing questions for ${state.position}. This usually takes less than a minute.`}
        </p>
      </section>
    );
  }

  if (!textMode && cameraState === "lost") {
    return (
      <section className={roomCard}>
        <h1 className="flex items-center gap-2 font-heading text-xl font-bold text-uk-heading">
          <CircleAlert className="h-5 w-5 text-amber-600" aria-hidden /> Interview paused
        </h1>
        <p className="mt-2 text-sm text-uk-body" role="alert">
          {cameraLostKind === "mic_lost" ? "Your microphone" : cameraLostKind === "blocked" ? "Camera and microphone access" : "Your camera"} stopped working. Your answers so far are saved. Turn it back on (check the camera symbol in the address bar, or close other apps using it) and continue.
        </p>
        <button type="button" className={`${primary} mt-5`} disabled={retrying} onClick={() => void cameraBack()}>
          {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Turn camera and microphone back on
        </button>
      </section>
    );
  }

  const mcqStage = state.phase === "test";
  const total = Math.max(1, state.questionCount);
  const pct = Math.round(((mcqStage ? total : Math.max(0, (q?.number ?? state.answered) - 1)) / total) * 100);
  const elapsed = state.startedAt ? Math.max(0, now - Date.parse(state.startedAt)) : 0;
  const suggested = state.durationMinutes * 60_000;
  const hard = hardLeft !== null;
  const timeNote = hard ? "" : elapsed > suggested ? "You have used the suggested interview time. Take the time you need to finish." : suggested - elapsed <= 5 * 60_000 && suggested > 10 * 60_000 ? "About 5 minutes of the suggested interview time left." : "";
  const hardWarning = !hard ? "" : timeUp ? "Time is up. Your answers are being saved." : hardLeft! <= 60_000 ? "1 minute left." : hardLeft! <= 5 * 60_000 ? "5 minutes left." : "";
  const statusText = recorder.status.failed
    ? `${typeof navigator !== "undefined" && !navigator.onLine ? "Connection lost" : "Connection problem"}: ${recorder.status.pending} part(s) waiting, saved on this computer.`
    : recorder.status.pending > 2
      ? `Saving recording… ${recorder.status.pending} parts waiting`
      : recording
        ? "Recording is saved as you go."
        : recorder.status.error;

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_18rem] lg:grid-rows-[auto_1fr] lg:gap-5">
      {notice && (
        <div role="status" data-testid="room-notice" className="fixed inset-x-3 top-3 z-50 mx-auto flex max-w-xl items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-lg dark:bg-amber-950 dark:text-amber-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p className="flex-1">{notice.text}</p>
          <button type="button" className="rounded p-0.5 hover:bg-amber-100 dark:hover:bg-amber-900" aria-label="Close this note" onClick={closeNotice}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <div className="min-w-0 space-y-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        {fairPlay.fullscreenLost && (
          <div data-testid="fullscreen-lost" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
            <p className="flex-1">Please continue the interview in full screen.</p>
            <button type="button" className={`${primary} h-9 px-4`} onClick={fairPlay.backToFullscreen}>
              <ArrowUpRight className="h-3.5 w-3.5" /> Full screen
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <h1 className="text-sm font-semibold text-uk-heading">{mcqStage ? "Multiple-choice test" : `Question ${q?.number ?? Math.min(total, state.answered + 1)} of ${total}`}</h1>
          <div className="h-2 min-w-32 flex-1 overflow-hidden rounded-full bg-uk-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Interview progress">
            <div className="h-full rounded-full bg-uk-blue transition-[width]" style={{ width: `${pct}%` }} />
          </div>
          {hard ? (
            <span
              data-testid="hard-timer"
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold tabular-nums ${hardLeft! <= 60_000 ? "bg-red-500/12 text-red-700 dark:text-red-300" : hardLeft! <= 5 * 60_000 ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-uk-surface-2 text-uk-body"}`}
              role="timer"
              aria-label={`Time left: ${mmss(hardLeft!)}`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden /> {mmss(hardLeft!)} left
            </span>
          ) : (
            <span className={`tabular-nums ${elapsed > suggested ? "text-amber-700 dark:text-amber-400" : "text-uk-muted"}`} role="timer" aria-label={`Time used: ${mmss(elapsed)} of about ${mmss(suggested)}`}>
              {mmss(elapsed)} / {mmss(suggested)}
            </span>
          )}
          <span className="sr-only" role="status" aria-atomic="true">{timeNote}</span>
          {hard && <span className="sr-only" aria-live="assertive" aria-atomic="true" data-testid="hard-warning">{hardWarning}</span>}
        </div>
        {hard && hardLeft! <= 60_000 && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-800 dark:text-red-300" aria-hidden>
            {timeUp ? "Time is up. Saving your answers…" : "Less than a minute left. Submit your answer now; a typed answer is saved automatically when the time is almost up."}
          </p>
        )}
        {hard && hardLeft! > 60_000 && hardLeft! <= 5 * 60_000 && (
          <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-900 dark:text-amber-200" aria-hidden>
            About 5 minutes left. The interview ends automatically at 00:00 and your answers so far are saved.
          </p>
        )}

        {mcqStage && state.test ? (
          <McqSection key={state.test.deadline ?? "start"} test={state.test} api={api} />
        ) : state.phase === "waiting" || state.phase === "finish" || !q ? (
          <div className={roomCard} data-testid="room-thinking">
            <div className="flex items-start gap-4">
              <Avatar thinking />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-uk-muted">AI interviewer</p>
                <p className="mt-1 text-lg font-medium leading-relaxed text-uk-heading" role="status" aria-live="polite">{state.phase === "finish" ? "Saving your interview…" : "Preparing the next question…"}</p>
                <p className="mt-2 text-sm text-uk-muted">Your last answer is saved. This takes a few seconds; please keep this page open.</p>
                {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
              </div>
            </div>
          </div>
        ) : (
          <QuestionTurn
            key={q.id}
            q={q}
            state={state}
            api={api}
            voice={voice}
            repeat={repeatTurn}
            getStream={() => cameraStreamRef.current}
            offset={recorder.offset}
            notify={notify}
            markInput={markInput}
            sending={sending}
            setSending={setSending}
            hardLeft={hardLeft}
            setError={setError}
            error={error}
          />
        )}
      </div>

      {!textMode && (
        <section
          aria-label="Your camera"
          data-face={face.state}
          data-voice={serverVoice ? "server" : "browser"}
          className={`${mcqStage ? "" : "sticky top-0 z-20"} order-first -mx-4 border-b border-uk-line bg-background/95 px-4 py-2 backdrop-blur-sm lg:static lg:z-auto lg:order-none lg:col-start-2 lg:row-start-1 lg:mx-0 lg:self-start lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none`}
        >
          <div className="flex items-center gap-3 lg:block lg:rounded-2xl lg:border lg:border-uk-line lg:bg-uk-card lg:p-3">
            <div className="relative h-20 w-28 shrink-0 overflow-hidden rounded-lg bg-black/80 sm:h-24 sm:w-36 lg:aspect-video lg:h-auto lg:w-full lg:rounded-xl">
              <video ref={cameraVideoRef} muted playsInline autoPlay className="h-full w-full -scale-x-100 object-cover" aria-label="Your camera preview" />
              <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white lg:left-2 lg:top-2 lg:gap-1.5 lg:px-2 lg:text-[11px]">
                <span className={`h-2 w-2 rounded-full ${recording ? "animate-pulse bg-red-500" : cameraState === "on" ? "bg-emerald-400" : "bg-amber-400"}`} aria-hidden />{" "}
                {recording ? "Recording" : cameraState === "on" ? "Camera on" : "Starting camera…"}
              </span>
            </div>
            <p className="min-w-0 flex-1 text-xs text-uk-muted lg:mt-2 lg:px-1" role="status">
              {face.notice === "no_face" ? (
                <span className="font-semibold text-amber-700 dark:text-amber-400" data-testid="face-notice">We can&apos;t see your face. Please sit in front of the camera.</span>
              ) : face.notice === "multiple" ? (
                <span className="font-semibold text-amber-700 dark:text-amber-400" data-testid="face-notice">More than one person is visible. Please take the interview alone.</span>
              ) : (
                statusText || (cameraState === "on" ? "Your camera is on." : "")
              )}
            </p>
          </div>
        </section>
      )}

      <aside className={`lg:col-start-2 ${textMode ? "lg:row-start-1" : "lg:row-start-2"}`} aria-label="About this interview">
        <div className={`${roomCard} text-sm text-uk-body`}>
          <p className="font-semibold text-uk-heading">{state.position}</p>
          <ul className="mt-2 space-y-1.5">
            <li className="flex items-center gap-2"><ListChecks className="h-3.5 w-3.5 shrink-0" aria-hidden /> {state.answered} answered</li>
            <li className="flex items-center gap-2"><Info className="h-3.5 w-3.5 shrink-0" aria-hidden /> Your answers are saved as you go. If the page closes, open your link again to continue.</li>
            <li className="flex items-center gap-2"><Eye className="h-3.5 w-3.5 shrink-0" aria-hidden /> Please stay on this page until you finish.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}

// --- one question and its answer ---------------------------------------------------------------------

type Voice = ReturnType<typeof useVoice>;
type Q = NonNullable<PortalState["question"]>;

function QuestionTurn({
  q, state, api, voice, repeat, getStream, offset, notify, markInput, sending, setSending, hardLeft, setError, error,
}: {
  q: Q;
  state: PortalState;
  api: Api;
  voice: Voice;
  repeat: () => void;
  getStream: () => MediaStream | null;
  offset: () => number | undefined;
  notify: (text: string) => void;
  markInput: () => void;
  sending: boolean;
  setSending: (b: boolean) => void;
  hardLeft: number | null;
  setError: (s: string) => void;
  error: string;
}) {
  const textMode = state.mode === "text";
  // The answer typed so far is kept as a draft for this question (restored after a reload).
  const [answer, setAnswer] = useState(() => readDraft<string>(`q:${q.id}`, ""));
  useEffect(() => {
    const t = setTimeout(() => writeDraft(`q:${q.id}`, answer), 400);
    return () => clearTimeout(t);
  }, [answer, q.id]);
  const [used, setUsed] = useState({ speech: false, typed: false });
  const [confirmSkip, setConfirmSkip] = useState(false);
  const heardRef = useRef(""); // what speech-to-text heard for this answer (sent with it for HR)
  const sendingRef = useRef(false);
  const pastedRef = useRef(false);
  const justPastedRef = useRef(false);
  const insertedRef = useRef(false);
  const startedAt = useRef(new Date().toISOString());

  const dictation = useDictation(
    state.speechLang,
    (text) => {
      if (!text) return;
      heardRef.current = heardRef.current ? `${heardRef.current} ${text}` : text;
      setAnswer((a) => (a ? `${a.replace(/\s+$/, "")} ${text}` : text));
      setUsed((u) => ({ ...u, speech: true }));
    },
    { provider: state.speechProvider, getToken: speechToken, getStream }
  );

  const submit = useCallback(
    async (skipped: boolean) => {
      if (sendingRef.current) return;
      if (!skipped && !answer.trim()) return;
      sendingRef.current = true;
      dictation.cancel();
      voice.stop();
      setSending(true);
      setError("");
      setConfirmSkip(false);
      const source = used.speech && used.typed ? "mixed" : used.speech ? "speech" : "typed";
      const res = await api("answer", {
        questionId: q.id,
        text: skipped ? "" : answer,
        skipped,
        source,
        spoken: skipped ? "" : heardRef.current,
        startedAt: startedAt.current,
        offsetMs: offset(),
      });
      if (res.ok) writeDraft(`q:${q.id}`, null);
      else setError(res.message ?? "Something went wrong. Please try again.");
      sendingRef.current = false;
      setSending(false);
    },
    [answer, api, dictation, offset, q.id, setError, setSending, used, voice]
  );

  // A typed (or spoken) answer is never lost to the clock: with 30 s left, a
  // non-empty draft is submitted once (checked again at 5 s if it was still empty at 30 s).
  const under30 = hardLeft !== null && hardLeft <= 30_000 && hardLeft > 0;
  const under5 = hardLeft !== null && hardLeft <= 5_000 && hardLeft > 0;
  const autoSentRef = useRef(false);
  const [autoSaved, setAutoSaved] = useState(false);
  useEffect(() => {
    if (!under30 || sendingRef.current || autoSentRef.current || !answer.trim()) return;
    autoSentRef.current = true;
    const t = setTimeout(() => {
      setAutoSaved(true);
      void submit(false);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [under30, under5]);

  return (
    <>
      <div className={roomCard}>
        <div className="flex items-start gap-4">
          <Avatar speaking={voice.speaking} thinking={sending} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-uk-muted">
              AI interviewer · {state.sections.find((x) => x.key === q.section)?.label ?? sectionNameOf(q.section)}
              {q.followUp && <span className="ml-2 rounded-full bg-violet-500/15 px-2 py-0.5 normal-case tracking-normal text-violet-700 dark:text-violet-300">Follow-up</span>}
            </p>
            <p className="mt-1 select-none text-lg font-medium leading-relaxed text-uk-heading" aria-live="polite" aria-atomic="true" lang={state.speechLang}>
              {sending ? "Thank you…" : q.text}
            </p>
            <div className="mt-3 flex flex-wrap gap-3 text-xs">
              <button type="button" className="inline-flex items-center gap-1 font-medium text-uk-muted underline hover:text-uk-heading" disabled={sending} aria-label="Hear the question again" onClick={repeat}>
                <RotateCcw className="h-3 w-3" aria-hidden /> Hear again
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 font-medium text-uk-muted underline hover:text-uk-heading"
                aria-pressed={voice.muted}
                onClick={() => {
                  voice.setMuted(!voice.muted);
                  voice.stop();
                }}
              >
                {voice.muted ? "Turn voice on" : "Mute voice"}
              </button>
              {!voice.muted && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-medium text-uk-muted underline hover:text-uk-heading"
                  aria-pressed={voice.rate !== VOICE_RATES.normal}
                  onClick={() => voice.setRate(voice.rate === VOICE_RATES.normal ? VOICE_RATES.slower : VOICE_RATES.normal)}
                >
                  <Timer className="h-3 w-3" aria-hidden /> {voice.rate === VOICE_RATES.normal ? "Speak slower" : "Normal speed"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className={roomCard}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="answer" className="text-sm font-semibold text-uk-heading">Your answer</label>
          {dictation.available && !textMode && (
            <button
              type="button"
              disabled={sending}
              aria-pressed={dictation.listening}
              onClick={() => {
                if (dictation.listening) dictation.stop();
                else {
                  voice.stop();
                  dictation.start();
                }
              }}
              className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors ${dictation.listening ? "bg-red-600 text-white hover:bg-red-700" : "bg-uk-heading text-uk-card hover:opacity-90"}`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${dictation.listening ? "animate-pulse bg-white" : "bg-red-500"}`} aria-hidden />
              {dictation.listening ? "Stop speaking" : answer ? "Speak more" : "Start speaking"}
            </button>
          )}
        </div>
        <textarea
          id="answer"
          rows={6}
          maxLength={ANSWER_MAX}
          className="mt-2 w-full rounded-xl border border-input bg-transparent p-3 text-base leading-relaxed text-uk-body outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          value={answer}
          disabled={sending}
          aria-describedby="answer-help"
          placeholder={dictation.available && !textMode ? 'Press "Start speaking" and answer out loud; your words appear here. You can also type or correct them.' : "Type your answer here."}
          onKeyDown={markInput}
          onSelect={markInput}
          onPointerDown={markInput}
          onChange={(e) => {
            markInput();
            const added = e.target.value.length - answer.length;
            // Undo / redo bring back the candidate's own text, and a spelling suggestion replaces a word.
            const inputType = (e.nativeEvent as InputEvent).inputType || "";
            const ownText = inputType === "historyUndo" || inputType === "historyRedo" || inputType === "insertReplacementText";
            // A big block appearing at once without a paste (drag and drop, an extension, autofill, the computer's own voice typing).
            if (added >= 40 && !ownText && !justPastedRef.current && !insertedRef.current) {
              insertedRef.current = true;
              sendFlag("text_inserted", { note: `Question ${q.number}: large insert, ${added} characters at once` });
            }
            justPastedRef.current = false;
            setAnswer(e.target.value);
            setUsed((u) => ({ ...u, typed: true }));
          }}
          onPaste={(e) => {
            // Pasting is turned off: answers are the candidate's own words (spoken or typed).
            e.preventDefault();
            if (!pastedRef.current) {
              pastedRef.current = true;
              sendFlag("paste", { note: `Question ${q.number}: tried to paste (blocked)` });
            }
            notify("Pasting is turned off in this interview. Please speak or type your answer in your own words.");
          }}
          onDrop={(e) => e.preventDefault()}
        />
        {dictation.listening && <p className="mt-1 min-h-5 text-sm italic text-uk-muted">{dictation.interim || "Listening…"}</p>}
        {dictation.error && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400" role="status">{dictation.error}</p>}
        {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        {autoSaved && <p className="sr-only" role="status">Time is almost up: your answer was submitted automatically.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={primary} disabled={sending || !answer.trim()} aria-busy={sending} onClick={() => void submit(false)}>
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {sending ? "Saving…" : "Submit answer"}
          </button>
          {confirmSkip ? (
            <span className="flex items-center gap-2 text-sm text-uk-body" role="group" aria-label="Skip this question?">
              Skip this question?
              <button type="button" className="font-semibold text-red-600 underline" disabled={sending} onClick={() => void submit(true)}>Yes, skip</button>
              <button type="button" className="font-semibold underline" disabled={sending} onClick={() => setConfirmSkip(false)}>No</button>
            </span>
          ) : (
            <button type="button" className={linkButton} disabled={sending} onClick={() => setConfirmSkip(true)}>
              Skip question
            </button>
          )}
        </div>
        <p id="answer-help" className="mt-3 text-xs text-uk-muted">Take your time. Speech-to-text can make small mistakes: you can correct them, and they never count against you.</p>
      </div>
    </>
  );
}

// --- the timed multiple-choice test ------------------------------------------------------------------
// Each choice is saved on the server as soon as it is clicked (so it survives
// a reload); the countdown follows the server's clock. At 0:00 the page
// submits once, retrying with growing pauses; the server also closes the test
// by itself shortly after the time is up.

function McqSection({ test, api }: { test: NonNullable<PortalState["test"]>; api: Api }) {
  const [answers, setAnswers] = useState<Record<string, number>>(() => ({ ...readDraft<Record<string, number>>("test", {}), ...test.chosen }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unsaved, setUnsaved] = useState(0);
  const [now, setNow] = useState(() => serverTime());
  const answersRef = useRef(answers);
  useEffect(() => {
    answersRef.current = answers;
    writeDraft("test", answers);
  }, [answers]);
  const submittingRef = useRef(false);
  const aliveRef = useRef(true);
  const versionRef = useRef<Record<string, number>>({});
  const chainRef = useRef<Record<string, Promise<void>>>({});
  const retryingRef = useRef(new Set<string>());

  useEffect(() => {
    aliveRef.current = true;
    const t = setInterval(() => setNow(serverTime()), 500);
    return () => {
      aliveRef.current = false;
      clearInterval(t);
    };
  }, []);

  const markRetrying = (id: string, on: boolean) => {
    if (on) retryingRef.current.add(id);
    else retryingRef.current.delete(id);
    if (aliveRef.current) setUnsaved(retryingRef.current.size);
  };

  // Saves one choice; network / server errors are retried quietly. A newer click on the same question replaces an older one not sent yet.
  const saveChoice = (id: string, choice: number) => {
    const version = (versionRef.current[id] ?? 0) + 1;
    versionRef.current[id] = version;
    const stale = () => !aliveRef.current || versionRef.current[id] !== version || submittingRef.current;
    const run = async () => {
      for (let attempt = 0; !stale(); attempt++) {
        const res = await call("test_choice", { questionId: id, choice });
        if (res.ok || !retryable(res)) {
          // 409: the test is over (the submit takes care of that).
          markRetrying(id, false);
          return;
        }
        markRetrying(id, true);
        await sleep(Math.min(30_000, 2000 * 2 ** Math.min(attempt, 4)));
      }
      markRetrying(id, false);
    };
    chainRef.current[id] = (chainRef.current[id] ?? Promise.resolve()).then(run, run);
  };

  const choose = (id: string, choice: number) => {
    if (submittingRef.current || answersRef.current[id] === choice) return;
    setAnswers((a) => ({ ...a, [id]: choice }));
    saveChoice(id, choice);
  };

  const submit = useCallback(
    async (auto: boolean) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setBusy(true);
      setError("");
      for (let attempt = 0; aliveRef.current; attempt++) {
        const res = await api("test_submit", { answers: answersRef.current, auto });
        if (res.ok && res.state && res.state.phase !== "test") {
          writeDraft("test", null);
          return;
        }
        if (!res.ok && !retryable(res) && (!auto || attempt >= 2)) {
          submittingRef.current = false;
          setBusy(false);
          setError(res.message ?? "Something went wrong. Please try again.");
          return;
        }
        if (!aliveRef.current) return;
        setError(res.offline ? "No connection: your answers are kept and we keep trying to submit them…" : "Submitting your answers… we keep trying.");
        await sleep(Math.min(30_000, 2000 * 2 ** Math.min(attempt, 4)));
      }
    },
    [api]
  );

  const [starting, setStarting] = useState(false);
  const left = test.deadline ? Date.parse(test.deadline) - now : null;
  const timeUp = left !== null && left <= 0;
  const timeWarning =
    left === null ? "" : timeUp ? "Time is up. Your answers are being submitted." : left <= 10_000 ? "10 seconds left." : left <= 60_000 ? "1 minute left." : left <= 5 * 60_000 && test.minutes > 5 ? "5 minutes left." : "";
  useEffect(() => {
    if (!timeUp) return;
    const t = setTimeout(() => void submit(true), 0); // once: submit() ignores further calls while it runs
    return () => clearTimeout(t);
  }, [timeUp, submit]);

  if (!test.deadline) {
    return (
      <div className={roomCard}>
        <h2 className="font-heading text-lg font-bold text-uk-heading">Last part: a short multiple-choice test</h2>
        <p className="mt-2 text-sm text-uk-body">
          {test.count} questions, {test.minutes} minutes. Choose one answer for each. When the time runs out, your answers are submitted automatically. You can change an answer until you submit.
        </p>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <button
          type="button"
          className={`${primary} mt-5`}
          disabled={starting}
          onClick={async () => {
            setStarting(true);
            const r = await api("test_start");
            if (!r.ok) setError(r.message ?? "Something went wrong. Please try again.");
            setStarting(false);
          }}
        >
          {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />} Start the test
        </button>
      </div>
    );
  }

  const unanswered = test.questions.length - test.questions.filter((m) => answers[m.id] !== undefined).length;
  return (
    <div className={roomCard}>
      <div className="sticky top-0 z-10 -mx-5 -mt-5 mb-4 flex items-center justify-between gap-3 rounded-t-2xl border-b border-uk-line bg-uk-card px-5 py-3 sm:-mx-6 sm:-mt-6 sm:px-6">
        <h2 className="font-heading text-base font-bold text-uk-heading">Multiple-choice test</h2>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${left! < 60_000 ? "bg-red-500/12 text-red-700 dark:text-red-300" : "bg-uk-surface-2 text-uk-body"}`}
          role="timer"
          aria-label={`Time left: ${mmss(left!)}`}
        >
          <Clock className="h-3.5 w-3.5" aria-hidden /> {mmss(left!)}
        </span>
      </div>
      <p className="sr-only" aria-live="assertive" aria-atomic="true">{timeWarning}</p>
      <ol className="space-y-6">
        {test.questions.map((m, n) => (
          <li key={m.id}>
            <fieldset>
              <legend className="select-none text-sm font-semibold text-uk-heading">
                {n + 1}. {m.question}
                {answers[m.id] === undefined && <span className="sr-only"> (not answered yet)</span>}
              </legend>
              <div className="mt-2 space-y-2">
                {m.options.map((o, k) => (
                  <label key={k} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm text-uk-body ${answers[m.id] === k ? "border-uk-blue bg-uk-blue/8" : "border-uk-line hover:bg-uk-surface-2"}`}>
                    <input type="radio" name={m.id} className="mt-0.5 accent-[var(--uk-blue)]" checked={answers[m.id] === k} disabled={busy || timeUp} onChange={() => choose(m.id, k)} />
                    <span className="select-none">{o}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </li>
        ))}
      </ol>
      {unsaved > 0 && !busy && <p className="mt-4 text-sm text-amber-700 dark:text-amber-400">Saving your choices… they are kept on this page and sent when you submit.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" className={primary} disabled={busy || timeUp} onClick={() => void submit(false)}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Submit test
        </button>
        {unanswered > 0 && <span className="text-sm text-amber-700 dark:text-amber-400">{unanswered} question{unanswered > 1 ? "s" : ""} not answered yet</span>}
      </div>
    </div>
  );
}

