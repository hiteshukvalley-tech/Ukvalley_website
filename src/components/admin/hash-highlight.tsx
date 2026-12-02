"use client";

import { useEffect } from "react";
import { HIGHLIGHT_CLASSES, HIGHLIGHT_MS, HIGHLIGHT_TRIES, HIGHLIGHT_WAIT_MS, hashTarget } from "@/lib/hash-highlight";

/**
 * Settings pages opened with a #link (e.g. /admin/account#integration-smtp from the email note's
 * "Fix the company email"): scrolls to that section and rings it briefly, as on GrowthValley. Parts
 * of the page may render later, so it waits for the section (up to 10 s). Also on a jump link
 * clicked on the page (hashchange). Renders nothing.
 */
export function HashHighlight() {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const cleanups: ReturnType<typeof setTimeout>[] = [];
    const run = () => {
      if (timer) clearInterval(timer);
      const id = hashTarget(window.location.hash);
      if (!id) return;
      let tries = 0;
      timer = setInterval(() => {
        const el = document.getElementById(id);
        tries += 1;
        if (el) {
          clearInterval(timer);
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          el.classList.add(...HIGHLIGHT_CLASSES);
          cleanups.push(setTimeout(() => el.classList.remove(...HIGHLIGHT_CLASSES), HIGHLIGHT_MS));
        } else if (tries > HIGHLIGHT_TRIES) clearInterval(timer);
      }, HIGHLIGHT_WAIT_MS);
    };
    run();
    window.addEventListener("hashchange", run);
    return () => {
      window.removeEventListener("hashchange", run);
      if (timer) clearInterval(timer);
      cleanups.forEach(clearTimeout);
    };
  }, []);
  return null;
}
