// Meta descriptions for search results. Pure (no imports), so it is unit-tested.

/**
 * A meta description cut to at most 160 characters at a word, with "…" (Google cuts longer ones
 * mid-sentence; QA found 30 pages up to 296 characters). Pure; shorter text is kept as it is.
 */
export function fitDescription(text: string | null | undefined, max = 160): string | undefined {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const atWord = cut.slice(0, cut.lastIndexOf(" ") > max * 0.6 ? cut.lastIndexOf(" ") : cut.length);
  return `${atWord.replace(/[\s,;:.\-–—]+$/, "")}…`;
}
