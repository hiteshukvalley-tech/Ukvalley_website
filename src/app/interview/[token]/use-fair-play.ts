"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sendFlag } from "./client-api";

// Warnings for HR during the interview (ports of GrowthValley's Room.jsx
// useAttentionFlags, useFairPlay and useRoomNotice). None of them stops the
// interview or decides anything; the candidate is told at once what is noted.

/** Tab switches (sent on return, with how long) and leaving the window (sent after 3 s or more). */
export function useAttentionFlags(active: boolean, notify: (text: string) => void) {
  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  });
  useEffect(() => {
    if (!active) return;
    let hiddenAt: number | null = null;
    let blurAt: number | null = null;
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt) {
        sendFlag("tab_hidden", { durationSec: (Date.now() - hiddenAt) / 1000 });
        notifyRef.current("You left the interview page. Please stay on this page until you finish: leaving it is noted for the hiring team.");
        hiddenAt = null;
      }
    };
    const onBlur = () => {
      if (!document.hidden) blurAt = Date.now();
    };
    const onFocus = () => {
      if (blurAt && !hiddenAt) {
        const sec = (Date.now() - blurAt) / 1000;
        if (sec >= 3) sendFlag("focus_lost", { durationSec: sec });
      }
      blurAt = null;
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [active]);
}

export const canFullscreen = () => typeof document !== "undefined" && !!document.fullscreenEnabled && !window.matchMedia("(pointer: coarse)").matches;

/**
 * Copying the questions, dropping text and the right-click menu are turned off
 * (each attempt is noted for HR). Full screen (on a computer) is asked for at
 * the start; leaving it is noted and the candidate can go back with one click.
 * A second screen connected at the start is noted once.
 */
export function useFairPlay(active: boolean, notify: (text: string) => void) {
  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  });
  const [fullscreenLost, setFullscreenLost] = useState(false);
  useEffect(() => {
    if (!active) return;
    let lastCopy = 0;
    const inAnswer = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("textarea");
    const onCopy = (e: ClipboardEvent) => {
      // Copying their OWN answer text is fine (e.g. to move a sentence).
      if (inAnswer(e)) return;
      e.preventDefault();
      if (Date.now() - lastCopy > 15_000) sendFlag("copy");
      lastCopy = Date.now();
      notifyRef.current("Copying the questions is turned off in this interview.");
    };
    const onMenu = (e: MouseEvent) => {
      if (!inAnswer(e)) e.preventDefault();
    };
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      sendFlag("paste", { note: "Dropped text or a file into the interview" });
      notifyRef.current("Dropping text into the interview is turned off. Please type or speak your answer.");
    };
    let wasFull = !!document.fullscreenElement;
    const onFullscreen = () => {
      const full = !!document.fullscreenElement;
      if (wasFull && !full) {
        sendFlag("fullscreen_exit");
        setFullscreenLost(true);
        notifyRef.current("You left full screen. Please go back to full screen for the rest of the interview.");
      }
      if (full) setFullscreenLost(false);
      wasFull = full;
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("contextmenu", onMenu);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    document.addEventListener("fullscreenchange", onFullscreen);
    // A second screen (Chrome / Edge tell this without asking): noted once per page load.
    if ((window.screen as Screen & { isExtended?: boolean }).isExtended === true) {
      let seen = false;
      try {
        seen = !!sessionStorage.getItem("uk-iv-second-screen");
        sessionStorage.setItem("uk-iv-second-screen", "1");
      } catch {}
      if (!seen) sendFlag("second_screen");
    }
    // Opened again (reload) out of full screen: offer to go back.
    const t = setTimeout(() => {
      if (canFullscreen() && !document.fullscreenElement) setFullscreenLost(true);
    }, 1500);
    return () => {
      clearTimeout(t);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("contextmenu", onMenu);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, [active]);
  const backToFullscreen = () => void document.documentElement.requestFullscreen?.().catch(() => {});
  return { fullscreenLost: active && fullscreenLost && canFullscreen(), backToFullscreen };
}

/** A short note at the top of the room (what was just noted for HR, or what is turned off). */
export function useRoomNotice(): [{ text: string; id: number } | null, (text: string) => void, () => void] {
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((text: string) => {
    clearTimeout(timer.current);
    setNotice({ text, id: Date.now() });
    timer.current = setTimeout(() => setNotice(null), 7000);
  }, []);
  const close = useCallback(() => setNotice(null), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [notice, show, close];
}
