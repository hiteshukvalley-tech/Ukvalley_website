"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { sendFlag } from "./client-api";
import { playVoice, stopVoice } from "./voice-bus";

// Speech in the interview (port of GrowthValley's interview/speech.js): the
// interviewer's voice (the server's AI voice through Deepgram, mixed into the
// recording, else the browser's own text-to-speech) and speech-to-text for the
// candidate's answers (Deepgram live, else the browser's speech recognition).
// Used by the interview room and the practice question.

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

const recognitionClass = (): (new () => Recognition) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

const noSubscribe = () => () => {};

export const speechOutputSupported = () => typeof window !== "undefined" && "speechSynthesis" in window;

// --- text-to-speech ----------------------------------------------------------------------------

const norm = (l: string) => String(l || "").replace("_", "-").toLowerCase();
// The clearest voices first: the browsers' online "natural" / neural voices, then Google's, then the rest.
const QUALITY = (v: SpeechSynthesisVoice) => (/natural|neural|online/i.test(v.name) ? 3 : /google/i.test(v.name) ? 2 : v.localService === false ? 1 : 0);
/** A voice for `lang`: the exact language and region, else the same language, else null (the browser's default). */
export function pickVoice(voices: readonly SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | null {
  const want = norm(lang);
  const base = want.split("-")[0];
  const best = (list: SpeechSynthesisVoice[]) => [...list].sort((a, b) => QUALITY(b) - QUALITY(a))[0] ?? null;
  return best(voices.filter((v) => norm(v.lang) === want)) ?? best(voices.filter((v) => norm(v.lang).split("-")[0] === base)) ?? null;
}

/** Spoken like the server voice: no markdown or symbols read out. */
export const sayable = (text: string) =>
  String(text || "")
    .replace(/(\*\*|__|\*|_|`)/g, "")
    .replace(/^\s*(?:[-•]|\d{1,2}[.)])\s+/gm, "")
    .replace(/\be\.g\.,?/gi, "for example,")
    .replace(/\bi\.e\.,?/gi, "that is,")
    .replace(/\s&\s/g, " and ")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\b(\w+)\/(\w+)\b/g, "$1 or $2")
    .replace(/\s+/g, " ")
    .trim();

/** Voice speed the candidate chose ("Speak slower" = 0.85), kept for this page load. */
export const VOICE_RATES = { normal: 1, slower: 0.85 } as const;

// The server voice failed and the browser's voice was used: reported once per page load.
let browserVoiceReported = false;

/** `startMuted`: a written interview has no voice by default (the candidate reads; it can be turned on). */
export function useVoice(lang: string, startMuted = false) {
  const [muted, setMutedState] = useState(startMuted);
  const [speaking, setSpeaking] = useState(false);
  const [rate, setRateState] = useState<number>(VOICE_RATES.normal);
  const mutedRef = useRef(startMuted);
  const rateRef = useRef<number>(VOICE_RATES.normal);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const setMuted = useCallback((m: boolean) => {
    mutedRef.current = m;
    setMutedState(m);
  }, []);
  const setRate = useCallback((r: number) => {
    rateRef.current = r;
    setRateState(r);
  }, []);

  // Browsers load their voices lazily: keep the list fresh.
  useEffect(() => {
    if (!speechOutputSupported()) return;
    const synth = window.speechSynthesis;
    const read = () => {
      voicesRef.current = synth.getVoices() || [];
    };
    read();
    synth.addEventListener?.("voiceschanged", read);
    return () => synth.removeEventListener?.("voiceschanged", read);
  }, []);

  const speakGen = useRef(0); // a newer speak() or stop() cancels audio still being fetched
  const stop = useCallback(() => {
    speakGen.current += 1;
    if (speechOutputSupported()) window.speechSynthesis.cancel();
    stopVoice();
    setSpeaking(false);
  }, []);

  // The browser's own voice (not in the recording).
  const speakBrowser = useCallback(
    (text: string, force = false) =>
      new Promise<void>((resolve) => {
        if (!speechOutputSupported() || (mutedRef.current && !force) || !text) return resolve();
        const synth = window.speechSynthesis;
        synth.cancel();
        const u = new SpeechSynthesisUtterance(sayable(text));
        u.lang = lang;
        const voices = voicesRef.current.length ? voicesRef.current : synth.getVoices() || [];
        const voice = pickVoice(voices, lang);
        if (voice) u.voice = voice;
        u.rate = 0.95 * rateRef.current;
        let done = false;
        const end = () => {
          if (done) return;
          done = true;
          setSpeaking(false);
          resolve();
        };
        u.onend = end;
        u.onerror = end;
        // Some browsers never fire "end": stop waiting after a generous estimate.
        setTimeout(end, Math.min(90_000, 3000 + text.length * 95));
        setSpeaking(true);
        synth.speak(u);
      }),
    [lang]
  );

  // `getAudio` (optional): fetches the server's AI voice for this text (mixed
  // into the recording). If it fails, the browser's own voice says it instead,
  // and HR is told once per page load ("ai_voice_browser": that question is not
  // in the recording). Only passed when the server voice is expected.
  const audioCache = useRef(new Map<string | number, ArrayBuffer>());
  const speak = useCallback(
    async (text: string, force = false, voiceKey: string | number | null = null, getAudio: (() => Promise<ArrayBuffer>) | null = null, fallbackNote = "") => {
      if ((mutedRef.current && !force) || !text) return;
      const gen = ++speakGen.current;
      if (!getAudio || voiceKey === null) return speakBrowser(text, force);
      if (speechOutputSupported()) window.speechSynthesis.cancel();
      stopVoice();
      setSpeaking(true);
      try {
        let bytes = audioCache.current.get(voiceKey);
        if (!bytes) {
          bytes = await getAudio();
          audioCache.current.set(voiceKey, bytes);
          if (audioCache.current.size > 30) audioCache.current.delete(audioCache.current.keys().next().value!);
        }
        // A newer question / "Hear again" took over: it owns the speaking state now.
        if (gen !== speakGen.current) return;
        if (mutedRef.current && !force) return setSpeaking(false);
        await playVoice(bytes, rateRef.current);
        if (gen === speakGen.current) setSpeaking(false);
      } catch {
        if (gen === speakGen.current) setSpeaking(false);
        if (gen === speakGen.current && (!mutedRef.current || force)) {
          if (!browserVoiceReported) {
            browserVoiceReported = true;
            sendFlag("ai_voice_browser", fallbackNote ? { note: fallbackNote.slice(0, 200) } : {});
          }
          await speakBrowser(text, force);
        }
      }
    },
    [speakBrowser]
  );

  useEffect(
    () => () => {
      if (speechOutputSupported()) window.speechSynthesis.cancel();
      stopVoice();
    },
    []
  );
  return { speak, stop, speaking, muted, setMuted, rate, setRate };
}

// --- speech-to-text ----------------------------------------------------------------------------
// Two engines, the same hook:
//   deepgram  live streaming: the microphone is turned into 16 kHz PCM here and
//             streamed to Deepgram over a WebSocket; words come back while the
//             candidate is still speaking. The server hands out a 60-second token per session.
//   browser   the browser's own recognition (Chrome / Edge). Also the fallback when Deepgram fails.

/** Errors after which listening again would only fail again: switch to typing. */
const DICTATION_FATAL: Record<string, string> = {
  "not-allowed": "Speech-to-text is blocked in this browser. Please type your answer.",
  "service-not-allowed": "Speech-to-text is blocked in this browser. Please type your answer.",
  "audio-capture": "Speech-to-text cannot hear your microphone. Please type your answer.",
  "language-not-supported": "Speech-to-text does not support this language in your browser. Please type your answer.",
  network: 'Speech-to-text needs a working internet connection and has stopped. Please type your answer, or press "Speak more" to try again.',
};
const DICTATION_RESTART_MS = 300;
/** Restarts in a row without hearing anything. */
export const DICTATION_MAX_RESTARTS = 8;

type AudioCtxClass = typeof AudioContext;
const audioCtxClass = (): AudioCtxClass | null =>
  typeof window === "undefined" ? null : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtxClass }).webkitAudioContext ?? null);

/** This browser can capture and stream the microphone (needed for Deepgram). */
export const streamingSupported = () =>
  !!(audioCtxClass() && typeof WebSocket !== "undefined" && typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaStream !== "undefined");

const TARGET_RATE = 16000;
const FRAME = 2048; // ~43 ms at 48 kHz: small pieces keep the delay low
const FINAL_WAIT_MS = 3000; // after Stop: wait this long for the last words before closing
const MAX_QUEUED = 200; // audio pieces kept while the connection opens (~8 s)

/** Float samples at `inRate` → 16-bit PCM at 16 kHz (averaging the samples of each output sample). */
function toPcm16(input: Float32Array, inRate: number): ArrayBuffer {
  const ratio = inRate / TARGET_RATE;
  const len = Math.max(0, Math.floor(input.length / ratio));
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out.buffer;
}

// Deepgram problems on this page: after 2 failed sessions in a row (or "not
// set up"), the browser's own recognition is used for the rest of the visit.
let deepgramFailures = 0;
let deepgramOff = false;
const deepgramUsable = () => !deepgramOff && deepgramFailures < 2 && streamingSupported();

/** Speech-to-text works here: Deepgram (any browser that can stream audio) or the browser's own recognition. */
export const speechInputSupported = (provider: "deepgram" | "browser" = "browser") =>
  recognitionClass() !== null || (provider === "deepgram" && deepgramUsable());

export type DictationOptions = {
  provider?: "deepgram" | "browser";
  /** a token and WebSocket address for one session; throws (with .status 404 when not set up) on failure */
  getToken?: () => Promise<{ url: string; accessToken: string }>;
  /** the camera stream, whose microphone is reused */
  getStream?: () => MediaStream | null;
};

type Session = { wanted: boolean; dead: boolean; restarts: number; timer: ReturnType<typeof setTimeout> | undefined; rec: Recognition | null; stopStream: ((discard: boolean) => void) | null };

/** Speech-to-text for one answer box. `onFinal(text)` gets each finished phrase. */
export function useDictation(lang: string, onFinal: (text: string) => void, options: DictationOptions = {}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const [engine, setEngine] = useState<"deepgram" | "browser" | null>(null);
  // Every listening session has its own state, so an old one ending late can
  // never restart itself or write into a later answer.
  const sessions = useRef(new Set<Session>());
  const currentRef = useRef<Session | null>(null);
  const onFinalRef = useRef(onFinal);
  const optionsRef = useRef(options);
  useEffect(() => {
    onFinalRef.current = onFinal;
    optionsRef.current = options;
  });
  const wantsDeepgram = options.provider === "deepgram" && !!options.getToken;

  // discard: also throw away words still being processed (the question changed or was submitted).
  const end = useCallback((discard: boolean) => {
    for (const sess of sessions.current) {
      sess.wanted = false;
      clearTimeout(sess.timer);
      if (discard) sess.dead = true;
      try {
        if (sess.stopStream) sess.stopStream(discard);
        else if (sess.rec) {
          if (discard) sess.rec.abort();
          else sess.rec.stop();
        }
      } catch {}
      if (discard) sessions.current.delete(sess);
    }
    currentRef.current = null;
    setListening(false);
    setInterim("");
    setEngine(null);
  }, []);
  /** Stop listening (words already spoken are still added). */
  const stop = useCallback(() => end(false), [end]);
  /** Stop listening and ignore anything still on its way (new question, answer submitted). */
  const cancel = useCallback(() => end(true), [end]);

  const start = useCallback(() => {
    end(false);
    setError("");
    const sess: Session = { wanted: true, dead: false, restarts: 0, timer: undefined, rec: null, stopStream: null };
    const isCurrent = () => currentRef.current === sess;
    const finish = () => {
      sess.wanted = false;
      clearTimeout(sess.timer);
      sessions.current.delete(sess);
      if (isCurrent()) {
        currentRef.current = null;
        setListening(false);
        setInterim("");
        setEngine(null);
      }
    };

    // ----- the browser's own recognition -----
    const startBrowser = () => {
      const R = recognitionClass();
      if (!R) {
        if (isCurrent()) setError('Speech-to-text is not available right now. Please type your answer, or press "Speak more" to try again.');
        return finish();
      }
      const rec = new R();
      sess.rec = rec;
      sess.stopStream = null;
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        if (sess.dead) return;
        sess.restarts = 0;
        let live = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) onFinalRef.current(r[0].transcript.trim());
          else live += r[0].transcript;
        }
        if (isCurrent()) setInterim(live);
      };
      rec.onerror = (e) => {
        const fatal = DICTATION_FATAL[e.error];
        if (!fatal || sess.dead) return; // "no-speech" / "aborted": handled by onend
        sess.wanted = false;
        if (isCurrent()) setError(fatal);
      };
      // Browsers stop listening after a pause: carry on (after a short pause, a
      // limited number of times in a row) until the candidate presses Stop.
      rec.onend = () => {
        if (isCurrent()) setInterim("");
        if (!sess.wanted || sess.dead) return finish();
        if (sess.restarts >= DICTATION_MAX_RESTARTS) {
          if (isCurrent()) setError('Speech-to-text stopped because it heard nothing for a while. Press "Speak more" to continue, or type.');
          return finish();
        }
        sess.restarts += 1;
        sess.timer = setTimeout(() => {
          if (!sess.wanted || sess.dead) return finish();
          try {
            rec.start();
          } catch {
            finish();
          }
        }, DICTATION_RESTART_MS);
      };
      if (isCurrent()) setEngine("browser");
      try {
        rec.start();
      } catch {
        finish();
      }
    };

    // ----- Deepgram (live streaming) -----
    const fallBack = (status?: number) => {
      deepgramFailures += 1;
      if (status === 404) deepgramOff = true; // not set up on the server
      if (!sess.wanted || sess.dead) return finish();
      return startBrowser();
    };

    const startDeepgram = async () => {
      if (isCurrent()) setEngine("deepgram");
      // Microphone first (the camera stream's microphone when there is one), so nothing said while connecting is lost.
      let stream = optionsRef.current.getStream?.() ?? null;
      let ownStream = false;
      if (!stream?.getAudioTracks().some((t) => t.readyState === "live")) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
          ownStream = true;
        } catch {
          if (isCurrent()) setError(DICTATION_FATAL["audio-capture"]);
          return finish();
        }
      }
      const mic = stream;
      if (!sess.wanted || sess.dead) {
        if (ownStream) mic.getTracks().forEach((t) => t.stop());
        return finish();
      }

      let ctx: AudioContext | null = null;
      let source: MediaStreamAudioSourceNode | null = null;
      let proc: ScriptProcessorNode | null = null;
      let ws: WebSocket | null = null;
      let opened = false;
      const queue: ArrayBuffer[] = [];
      const stopAudio = () => {
        try {
          proc?.disconnect();
          source?.disconnect();
        } catch {}
        if (proc) proc.onaudioprocess = null;
        void ctx?.close().catch(() => {});
        ctx = null;
        if (ownStream) mic.getTracks().forEach((t) => t.stop());
        ownStream = false;
      };
      try {
        const Ctx = audioCtxClass()!;
        const c = new Ctx();
        ctx = c;
        source = c.createMediaStreamSource(new MediaStream(mic.getAudioTracks()));
        proc = c.createScriptProcessor(FRAME, 1, 1);
        const mute = c.createGain(); // the processor must reach the speakers to run: silently
        mute.gain.value = 0;
        proc.onaudioprocess = (e) => {
          if (!sess.wanted || sess.dead || !ctx) return;
          const pcm = toPcm16(e.inputBuffer.getChannelData(0), c.sampleRate);
          if (ws?.readyState === 1) ws.send(pcm);
          else if (queue.length < MAX_QUEUED) queue.push(pcm);
        };
        source.connect(proc);
        proc.connect(mute);
        mute.connect(c.destination);
        void c.resume().catch(() => {});
      } catch {
        stopAudio();
        return fallBack();
      }
      const closeWhenDone = () => {
        if (!ws) return;
        queue.splice(0).forEach((b) => ws!.send(b));
        ws.send(JSON.stringify({ type: "Finalize" }));
        ws.send(JSON.stringify({ type: "CloseStream" }));
        sess.timer = setTimeout(() => ws?.close(), FINAL_WAIT_MS);
      };
      sess.stopStream = (discard) => {
        stopAudio();
        clearTimeout(sess.timer);
        if (!ws) {
          // Still fetching the token: Stop finishes once connected (onopen), Cancel ends it now.
          if (discard) finish();
          return;
        }
        if (ws.readyState > 1) return finish();
        if (discard || ws.readyState !== 1) {
          if (discard || ws.readyState !== 0) ws.close();
          if (discard) finish();
          return;
        }
        closeWhenDone();
      };

      let info: { url: string; accessToken: string };
      try {
        info = await optionsRef.current.getToken!();
      } catch (err) {
        stopAudio();
        sess.stopStream = null;
        return fallBack((err as { status?: number }).status);
      }
      if (sess.dead || (!sess.wanted && !queue.length)) {
        stopAudio();
        sess.stopStream = null;
        return finish();
      }
      try {
        const sep = info.url.includes("?") ? "&" : "?";
        ws = new WebSocket(`${info.url}${sep}encoding=linear16&sample_rate=${TARGET_RATE}&channels=1`, ["bearer", info.accessToken]);
        ws.binaryType = "arraybuffer";
      } catch {
        stopAudio();
        sess.stopStream = null;
        return fallBack();
      }
      ws.onopen = () => {
        opened = true;
        deepgramFailures = 0;
        if (sess.dead) return ws?.close();
        queue.splice(0).forEach((b) => ws!.send(b));
        // Stop was pressed while connecting: ask for the words of the audio sent so far, then close.
        if (!sess.wanted) closeWhenDone();
      };
      ws.onmessage = (ev) => {
        if (sess.dead || typeof ev.data !== "string") return;
        let m: { type?: string; is_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (m.type !== "Results") return;
        const text = String(m.channel?.alternatives?.[0]?.transcript ?? "").trim();
        if (m.is_final) {
          if (text) onFinalRef.current(text);
          if (isCurrent()) setInterim("");
        } else if (isCurrent()) setInterim(text);
      };
      ws.onerror = () => {};
      ws.onclose = (ev) => {
        clearTimeout(sess.timer);
        stopAudio();
        sess.stopStream = null;
        if (sess.dead) return finish();
        if (!opened) return fallBack(); // the connection was refused: the browser's recognition instead
        if (sess.wanted && ev.code !== 1000 && isCurrent()) setError('Speech-to-text was interrupted. Press "Speak more" to continue, or type.');
        return finish();
      };
    };

    sessions.current.add(sess);
    currentRef.current = sess;
    setListening(true);
    if (wantsDeepgram && deepgramUsable()) void startDeepgram();
    else startBrowser();
  }, [lang, end, wantsDeepgram]);

  useEffect(() => cancel, [cancel]);
  // Read in the browser only (the server renders "not available"), so hydration never mismatches.
  const available = useSyncExternalStore(noSubscribe, () => recognitionClass() !== null || (wantsDeepgram && deepgramUsable()), () => false);
  return { available, listening, interim, error, engine, start, stop, cancel };
}
