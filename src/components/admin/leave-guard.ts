"use client";

import { useEffect, useId } from "react";
import { confirmDialog } from "./confirm-dialog";

/*
 * Unsaved changes, panel-wide (GrowthValley's lib/unsaved.js): a form calls
 * useUnsavedChanges(dirty). While any form is dirty,
 *   - closing or reloading the tab asks the browser's own question,
 *   - a click on a link inside the panel asks first ("Leave this page?"),
 *   - the shell's own navigation (search, Go back, Sign out) calls confirmLeave().
 */

const dirtyForms = new Set<string>();
let installed = false;

export const LEAVE_MESSAGE = "Leave this page? Your unsaved changes will be lost.";

/** True when some form on the page has unsaved changes. */
export const hasUnsavedChanges = () => dirtyForms.size > 0;

/**
 * Asks before leaving when there are unsaved changes; true = go ahead. After
 * "Leave", the changes count as dropped (the next navigation doesn't ask again).
 */
export async function confirmLeave(): Promise<boolean> {
  if (!hasUnsavedChanges()) return true;
  const ok = await confirmDialog(LEAVE_MESSAGE);
  if (ok) dirtyForms.clear();
  return ok;
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (hasUnsavedChanges()) e.preventDefault();
}

function onClick(e: MouseEvent) {
  if (!hasUnsavedChanges() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin) return;
  // A jump link on the same page leaves nothing.
  if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
  e.preventDefault();
  e.stopPropagation();
  void confirmLeave().then((ok) => {
    if (ok) window.location.assign(url.href);
  });
}

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("beforeunload", onBeforeUnload);
  // capture: before Next's <Link> starts its client-side navigation
  document.addEventListener("click", onClick, true);
}

/** Registers this form's unsaved state with the panel-wide guard. */
export function useUnsavedChanges(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    install();
    if (dirty) dirtyForms.add(id);
    else dirtyForms.delete(id);
    return () => {
      dirtyForms.delete(id);
    };
  }, [dirty, id]);
}
