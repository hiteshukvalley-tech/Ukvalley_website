// The ring a settings section gets when the page is opened with its #link (GrowthValley's
// AccountSettings: ring-2 for 2.5 s), in Ukvalley's colours. Client-safe; the component is
// components/admin/hash-highlight.tsx. The class names are written out here so Tailwind keeps them.

export const HIGHLIGHT_CLASSES = ["ring-2", "ring-uk-blue", "ring-offset-2", "ring-offset-uk-surface"] as const;
/** How long the ring stays. */
export const HIGHLIGHT_MS = 2500;
/** Waits for the section this often, this many times (10 s). */
export const HIGHLIGHT_WAIT_MS = 250;
export const HIGHLIGHT_TRIES = 40;

/** The element id a location hash points at ("#integration-smtp" → "integration-smtp"); "" for none or an unsafe one. */
export function hashTarget(hash: string): string {
  let id = "";
  try {
    id = decodeURIComponent(String(hash || "").replace(/^#/, ""));
  } catch {
    return "";
  }
  return /^[A-Za-z][\w:.-]{0,100}$/.test(id) ? id : "";
}
