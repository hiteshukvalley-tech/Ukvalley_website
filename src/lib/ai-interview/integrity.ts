// Interview integrity (port of GrowthValley's services/integrity.js): one
// rating from all the warnings of an AI interview, so a candidate who cheated
// (pasted / copied, kept leaving the interview, another person in the camera,
// a second screen…) can't be shortlisted on the score alone.
//
//   clean   : nothing, or only things that happen to honest candidates (a reconnect, a face check that could not run, the browser voice);
//   minor   : a few warnings: HR should glance at them;
//   serious : many or strong warnings: never shortlisted automatically (lifecycle runAutomation).
//
// The rating never changes the AI score and never rejects anyone by itself: HR decides. Pure.

import { cheatFlagLabel, type CheatFlagKind } from "./types.ts";

/** Points per warning. Blocked copy / paste attempts still count: they show intent. */
export const INTEGRITY_POINTS: Record<CheatFlagKind, number> = {
  paste: 3,
  copy: 2,
  text_inserted: 3,
  second_screen: 3,
  multiple_faces: 4,
  reading_pattern: 2,
  camera_lost: 2,
  tab_hidden: 1,
  fullscreen_exit: 1,
  no_face: 1,
  looking_away: 1,
  mic_lost: 1,
  focus_lost: 0.5,
  window_blur: 0.5,
  answer_rewritten: 0.5,
  reconnected: 0,
  resumed: 0,
  offline: 0,
  face_check_off: 0,
  ai_voice_browser: 0,
};
/** A tab switch or a window left for 30 seconds or more weighs double. */
export const LONG_AWAY_SEC = 30;
export const MINOR_FROM = 3;
export const SERIOUS_FROM = 8;

export type IntegrityLevel = "clean" | "minor" | "serious";
export const INTEGRITY_LABELS: Record<IntegrityLevel, string> = { clean: "Clean", minor: "Minor concerns", serious: "Serious concerns" };

export type Integrity = { level: IntegrityLevel; label: string; points: number; reasons: { kind: string; label: string; count: number }[] };
type FlagLike = { kind: string; durationSec?: number | null };

/** { level, label, points, reasons } from an interview's flags. */
export function integrityOf(flags: readonly FlagLike[] | null | undefined = []): Integrity {
  let points = 0;
  const counts = new Map<string, number>();
  for (const f of flags ?? []) {
    const base = INTEGRITY_POINTS[f.kind as CheatFlagKind] ?? 0;
    if (!base) continue;
    const away = f.kind === "tab_hidden" || f.kind === "focus_lost" || f.kind === "window_blur";
    const long = away && Number(f.durationSec) >= LONG_AWAY_SEC;
    points += long ? base * 2 : base;
    counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
  }
  points = Math.round(points * 10) / 10;
  const level: IntegrityLevel = points >= SERIOUS_FROM ? "serious" : points >= MINOR_FROM ? "minor" : "clean";
  const weight = (k: string) => INTEGRITY_POINTS[k as CheatFlagKind] ?? 0;
  const reasons = [...counts.entries()]
    .sort((a, b) => weight(b[0]) * b[1] - weight(a[0]) * a[1])
    .map(([kind, count]) => ({ kind, label: cheatFlagLabel[kind as CheatFlagKind] ?? kind, count }));
  return { level, label: INTEGRITY_LABELS[level], points, reasons };
}

/** "Serious concerns: Pasted… (3×), Switched to another tab (5×)" for notes and emails. */
export const integrityText = (integ: Integrity) =>
  `${integ.label}${integ.reasons.length ? `: ${integ.reasons.slice(0, 4).map((r) => `${r.label}${r.count > 1 ? ` (${r.count}×)` : ""}`).join(", ")}` : ""}`;
