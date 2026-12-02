"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** The form's text values (files left out), in order: equal strings = nothing changed. */
function serialize(form: HTMLFormElement): string {
  const out: string[] = [];
  for (const [k, v] of new FormData(form)) if (typeof v === "string") out.push(`${k}=${v}`);
  return out.join("\u0000");
}

/**
 * Whether an (uncontrolled) form differs from what was last saved, for the unsaved-changes guard
 * (leave-guard.ts) and the "Unsaved changes" badge. The saved state is read from the form when it
 * first shows and again whenever `version` changes with `saved` true (a successful save re-keys
 * the form); after a failed save the form keeps what was typed and stays "unsaved".
 */
export function useFormDirty(formRef: RefObject<HTMLFormElement | null>, version: unknown, saved: boolean): boolean {
  const base = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    if (base.current === null || saved) base.current = serialize(form);
    const check = () => setDirty(serialize(form) !== base.current);
    // After this render (the form's new default values are in place).
    const t = window.setTimeout(check, 0);
    form.addEventListener("input", check);
    form.addEventListener("change", check);
    return () => {
      window.clearTimeout(t);
      form.removeEventListener("input", check);
      form.removeEventListener("change", check);
    };
  }, [formRef, version, saved]);
  return dirty;
}
