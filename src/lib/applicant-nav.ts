// Previous / Next applicant on the application page (as GrowthValley's
// lib/applicantNav.js). The applicant lists save the order of the page on
// screen; the application page then offers the neighbours in that same order,
// and "Back to the list" returns to the list with its filters. Kept in
// sessionStorage (this tab only); without it (e.g. a link from an email) the
// buttons simply don't show. Browser-only.

const KEY = "uk-applicant-nav";

export type ApplicantRef = { id: string; name: string };

/** `items` in list order; `back`: the list's address (path + query). */
export function saveApplicantOrder(items: ApplicantRef[], back: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ items: items.slice(0, 200), back, at: Date.now() }));
  } catch {
    // storage blocked: no Previous / Next
  }
}

/** { prev, next, index, total, back } around `id`, or null when it is not in the saved list. */
export function applicantNeighbours(id: string, raw?: string | null): {
  prev: ApplicantRef | null; next: ApplicantRef | null; index: number; total: number; back: string | null;
} | null {
  try {
    const saved = JSON.parse(raw ?? sessionStorage.getItem(KEY) ?? "null") as { items?: unknown; back?: unknown } | null;
    const items = Array.isArray(saved?.items)
      ? (saved.items as unknown[]).filter((x): x is ApplicantRef => !!x && typeof (x as ApplicantRef).id === "string" && typeof (x as ApplicantRef).name === "string")
      : [];
    const i = items.findIndex((x) => x.id === id);
    if (i < 0) return null;
    // Only addresses inside the admin panel (the saved value is ours, but stay safe).
    const back = typeof saved?.back === "string" && saved.back.startsWith("/admin/") && !saved.back.startsWith("//") ? saved.back : null;
    return { prev: items[i - 1] ?? null, next: items[i + 1] ?? null, index: i, total: items.length, back };
  } catch {
    return null;
  }
}
