"use client";

// The AI interviewer's voice in the recording (port of GrowthValley's voiceBus.js).
// A browser cannot record its own built-in voice (speechSynthesis). So the
// server turns each question into audio (Deepgram), and this page plays it
// through one AudioContext that feeds both the speakers and the recording: the
// recorded sound is the candidate's microphone + the AI voice, mixed. The
// microphone is never sent to the speakers (no echo).
//
//   mic ───────────────┐
//                      ├──► recording track (MediaStreamDestination)
//   AI voice ──► bus ──┤
//                      └──► speakers

type Ctx = AudioContext;
const AudioCtx = (): (typeof AudioContext) | null =>
  typeof window === "undefined" ? null : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ?? null;

let ctx: Ctx | null = null;
let bus: GainNode | null = null; // AI voice → speakers (+ the recording while one is running)
let mix: { dest: MediaStreamAudioDestinationNode; micSource: MediaStreamAudioSourceNode } | null = null;

const context = (): Ctx | null => {
  const C = AudioCtx();
  if (!C) return null;
  if (!ctx || ctx.state === "closed") {
    ctx = new C();
    bus = ctx.createGain();
    bus.connect(ctx.destination);
    mix = null;
  }
  void ctx.resume?.().catch(() => {});
  return ctx;
};

/**
 * The stream to record: the camera's video plus one audio track that mixes the
 * microphone and the AI voice. Without Web Audio the camera stream itself is returned.
 */
export function mixedRecordingStream(camera: MediaStream): { stream: MediaStream; close: () => void; mixed: boolean } {
  const c = context();
  const mic = camera.getAudioTracks();
  if (!c || !bus || !c.createMediaStreamDestination || !mic.length) return { stream: camera, close: () => {}, mixed: false };
  try {
    const dest = c.createMediaStreamDestination();
    const micSource = c.createMediaStreamSource(new MediaStream(mic));
    micSource.connect(dest);
    bus.connect(dest);
    const mine = { dest, micSource };
    mix = mine;
    const stream = new MediaStream([...camera.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    return {
      stream,
      mixed: true,
      close: () => {
        try {
          micSource.disconnect();
          bus?.disconnect(dest);
        } catch {}
        if (mix === mine) mix = null;
      },
    };
  } catch {
    return { stream: camera, close: () => {}, mixed: false };
  }
}

let current: { stop: () => void; done: () => void } | null = null;

/** Stops the AI voice. */
export function stopVoice() {
  const cur = current;
  current = null;
  if (cur) {
    try {
      cur.stop();
    } catch {}
    cur.done();
  }
}

/**
 * Plays MP3 bytes as the AI voice (speakers and, while recording, the
 * recording). Resolves when it has finished or was stopped; rejects when the
 * audio can't be played. `rate` < 1 ("Speak slower"): played through an
 * <audio> element, which slows the voice down without lowering its pitch.
 */
export async function playVoice(bytes: ArrayBuffer, rate = 1): Promise<void> {
  const c = context();
  if (!c || !bus) throw new Error("No Web Audio");
  if (rate !== 1 && typeof Audio !== "undefined") return playSlower(c, bytes, rate);
  const buffer = await c.decodeAudioData(bytes.slice(0));
  stopVoice();
  return new Promise<void>((resolve) => {
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(bus!);
    const me = { stop: () => source.stop(), done: resolve };
    current = me;
    source.onended = () => {
      if (current === me) current = null;
      resolve();
    };
    source.start();
  });
}

function playSlower(c: Ctx, bytes: ArrayBuffer, rate: number): Promise<void> {
  stopVoice();
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
  const el = new Audio();
  el.src = url;
  el.preservesPitch = true;
  el.playbackRate = rate;
  const node = c.createMediaElementSource(el);
  node.connect(bus!);
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const finish = (err?: unknown) => {
      if (finished) return;
      finished = true;
      if (current === me) current = null;
      try {
        el.pause();
        node.disconnect();
      } catch {}
      URL.revokeObjectURL(url);
      if (err) reject(err);
      else resolve();
    };
    const me = { stop: () => finish(), done: () => finish() };
    current = me;
    el.onended = () => finish();
    el.onerror = () => finish(new Error("The AI voice could not be played"));
    el.play().catch((err) => finish(err));
  });
}
