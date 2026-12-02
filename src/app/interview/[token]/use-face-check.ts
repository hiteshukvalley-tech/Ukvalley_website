"use client";

import { useEffect, useState, type RefObject } from "react";
import { countSweeps } from "@/lib/ai-interview/face-math";
import { sendFlag } from "./client-api";

// Face check in the candidate's browser (port of GrowthValley's interview/face.js),
// with MediaPipe Face Landmarker. The camera picture never leaves the browser
// for this: only warnings for HR are sent ("things to check", never a decision):
//   no_face         no face in the camera for 5 s or more
//   multiple_faces  two or more faces for 2 s or more
//   looking_away    head turned away or eyes far off the screen for 6 s or more
//   reading_pattern the eyes repeatedly drift one way and jump back, like
//                   reading lines of text, while answering (4+ sweeps in 20 s)
//   face_check_off  the check could not run (sent once, with the short reason)
// looking_away and reading_pattern are paused while the candidate types or
// edits the answer and for the first seconds after a new question appears.
// The library, WebAssembly and model are served from /interview/face/ (copied
// from @mediapipe/tasks-vision 0.10.x, as GrowthValley does; no CDN).

const BASE = "/interview/face";
const EVERY_MS = 200; // 5 checks a second
const NO_FACE_MS = 5000;
const MULTI_MS = 2000;
const AWAY_MS = 6000;
const NOTICE_MS = 3000; // the candidate is told after this long (no face / another person)
const READ_WINDOW_MS = 20_000;
const READ_SWEEPS = 4;
const MAX_PER_KIND = 20;
// A long episode is reported in pieces of this length while it lasts.
const CHUNK_MS = 30_000;
const TYPING_MS = 4000;
const NEW_QUESTION_MS = 8000;
const MAX_DETECT_ERRORS = 10;

type Category = { categoryName: string; score: number };
type Result = { faceLandmarks?: unknown[]; faceBlendshapes?: { categories?: Category[] }[]; facialTransformationMatrixes?: { data?: number[] }[] };
type Landmarker = { detectForVideo: (v: HTMLVideoElement, t: number) => Result; close: () => void };
type Vision = {
  FilesetResolver: { forVisionTasks: (path: string) => Promise<unknown> };
  FaceLandmarker: { createFromOptions: (files: unknown, options: Record<string, unknown>) => Promise<Landmarker> };
};

/** The face check's context, read on every check. */
export type FaceContext = { number?: number; answering: boolean; questionAt: number; inputAt: number };

// Head angles (degrees) from the face's transformation matrix (column-major 4×4).
const angles = (m?: number[]) => {
  if (!m || m.length < 11) return { yaw: 0, pitch: 0 };
  const yaw = (Math.asin(Math.max(-1, Math.min(1, -m[2]))) * 180) / Math.PI;
  const pitch = (Math.atan2(m[6], m[10]) * 180) / Math.PI;
  return { yaw, pitch };
};
const blend = (cats?: Category[]) => Object.fromEntries((cats ?? []).map((c) => [c.categoryName, c.score])) as Record<string, number>;
const reasonOf = (prefix: string, err: unknown) => `${prefix}${(err as Error)?.message ? `: ${String((err as Error).message)}` : ""}`.slice(0, 200);

/** Watches the camera preview `videoRef` while `active`. Returns { state, notice }. */
export function useFaceCheck(videoRef: RefObject<HTMLVideoElement | null>, active: boolean, contextRef: RefObject<FaceContext>) {
  const [state, setState] = useState<"off" | "loading" | "on" | "unavailable">("off");
  const [notice, setNotice] = useState<null | "no_face" | "multiple">(null);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let landmarker: Landmarker | null = null;
    const sent: Record<string, number> = {};
    const flag = (kind: string, extra: { durationSec?: number } = {}) => {
      sent[kind] = (sent[kind] ?? 0) + 1;
      if (sent[kind] > MAX_PER_KIND) return;
      const n = contextRef.current?.number;
      sendFlag(kind, { ...extra, ...(n ? { note: `Question ${n}` } : {}) });
    };
    const ep: Record<"none" | "multi" | "away", number | null> = { none: null, multi: null, away: null };
    const end = (key: keyof typeof ep, kind: string, min: number, now: number) => {
      const s = ep[key];
      if (s !== null && now - s >= min) flag(kind, { durationSec: Math.round((now - s) / 1000) });
      ep[key] = null;
    };
    const chunk = (key: keyof typeof ep, kind: string, now: number) => {
      const s = ep[key];
      if (s !== null && now - s >= CHUNK_MS) {
        flag(kind, { durationSec: Math.round((now - s) / 1000) });
        ep[key] = now;
      }
    };
    let gaze: { t: number; h: number }[] = [];
    let smooth: number | null = null;
    let readFlagged: number | undefined = -1;
    let detectErrors = 0;
    let offSent = false;
    const reportOff = (note: string) => {
      if (offSent) return;
      offSent = true;
      sendFlag("face_check_off", { note });
    };

    const tick = () => {
      if (stopped) return;
      const video = videoRef.current;
      const now = performance.now();
      if (landmarker && video && video.readyState >= 2 && video.videoWidth) {
        let r: Result | null = null;
        try {
          r = landmarker.detectForVideo(video, now);
          detectErrors = 0;
        } catch (err) {
          r = null;
          detectErrors += 1;
          if (detectErrors >= MAX_DETECT_ERRORS) {
            stopped = true;
            end("none", "no_face", NO_FACE_MS, now);
            end("multi", "multiple_faces", MULTI_MS, now);
            end("away", "looking_away", AWAY_MS, now);
            try {
              landmarker.close();
            } catch {}
            landmarker = null;
            setNotice(null);
            setState("unavailable");
            reportOff(reasonOf(`Face detection failed ${MAX_DETECT_ERRORS} times in a row`, err));
            return;
          }
        }
        if (r) {
          const faces = r.faceLandmarks?.length ?? 0;
          if (faces === 0) {
            if (ep.none === null) ep.none = now;
            end("multi", "multiple_faces", MULTI_MS, now);
            end("away", "looking_away", AWAY_MS, now);
            gaze = [];
          } else {
            end("none", "no_face", NO_FACE_MS, now);
            if (faces > 1) {
              if (ep.multi === null) ep.multi = now;
            } else end("multi", "multiple_faces", MULTI_MS, now);
            const b = blend(r.faceBlendshapes?.[0]?.categories);
            const { yaw, pitch } = angles(r.facialTransformationMatrixes?.[0]?.data);
            const eyeX = ((b.eyeLookInLeft ?? 0) - (b.eyeLookOutLeft ?? 0) + (b.eyeLookOutRight ?? 0) - (b.eyeLookInRight ?? 0)) / 2;
            const down = ((b.eyeLookDownLeft ?? 0) + (b.eyeLookDownRight ?? 0)) / 2;
            const ctx = contextRef.current ?? { answering: false, questionAt: -Infinity, inputAt: -Infinity };
            const paused = now - ctx.inputAt < TYPING_MS || now - ctx.questionAt < NEW_QUESTION_MS;
            const away = Math.abs(yaw) > 35 || Math.abs(pitch) > 30 || Math.abs(eyeX) > 0.6 || down > 0.7;
            if (paused) end("away", "looking_away", AWAY_MS, now);
            else if (away) {
              if (ep.away === null) ep.away = now;
            } else end("away", "looking_away", AWAY_MS, now);
            const h = eyeX + yaw / 45;
            smooth = smooth === null ? h : smooth * 0.4 + h * 0.6;
            if (ctx.answering && !paused) {
              gaze.push({ t: now, h: smooth });
              gaze = gaze.filter((g) => now - g.t <= READ_WINDOW_MS);
              if (readFlagged !== ctx.number && gaze.length > 20) {
                const { pos, neg } = countSweeps(gaze);
                if (Math.max(pos, neg) >= READ_SWEEPS) {
                  readFlagged = ctx.number;
                  flag("reading_pattern", { durationSec: Math.round((gaze[gaze.length - 1].t - gaze[0].t) / 1000) });
                  gaze = [];
                }
              }
            } else gaze = [];
          }
          chunk("none", "no_face", now);
          chunk("multi", "multiple_faces", now);
          chunk("away", "looking_away", now);
          setNotice(ep.none !== null && now - ep.none >= NOTICE_MS ? "no_face" : ep.multi !== null && now - ep.multi >= NOTICE_MS ? "multiple" : null);
        }
      }
      timer = setTimeout(tick, EVERY_MS);
    };

    void (async () => {
      setState("loading");
      try {
        const url = `${BASE}/vision_bundle.mjs`;
        const vision = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as Vision;
        const files = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
        const options = (delegate: "GPU" | "CPU") => ({
          baseOptions: { modelAssetPath: `${BASE}/face_landmarker.task`, delegate },
          runningMode: "VIDEO",
          numFaces: 2,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        });
        let lm: Landmarker;
        try {
          lm = await vision.FaceLandmarker.createFromOptions(files, options("GPU"));
        } catch {
          lm = await vision.FaceLandmarker.createFromOptions(files, options("CPU"));
        }
        if (stopped) {
          lm.close();
          return;
        }
        landmarker = lm;
        setState("on");
        tick();
      } catch (err) {
        // Old browser or graphics: the interview carries on without the face check (HR is told).
        if (!stopped) {
          setState("unavailable");
          reportOff(reasonOf("Face check could not load", err));
        }
      }
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      const now = performance.now();
      end("none", "no_face", NO_FACE_MS, now);
      end("multi", "multiple_faces", MULTI_MS, now);
      end("away", "looking_away", AWAY_MS, now);
      try {
        landmarker?.close();
      } catch {}
      setNotice(null);
      setState("off");
    };
  }, [active, videoRef, contextRef]);

  return { state, notice };
}
