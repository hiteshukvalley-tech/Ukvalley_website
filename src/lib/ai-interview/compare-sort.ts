// Compare AI scores: the ranking's sort orders (GrowthValley's sortCompareRows). Pure (tests).

export type SortableRow = { rank: number; name: string; completedAt: string | null; scores: Record<string, number | null> };

/** score (rank), name (A–Z), date (latest completed first) or an area (best first); missing values last, ties by rank (GrowthValley's sortCompareRows). */
export function sortCompareRows<T extends SortableRow>(rows: T[], sort: string): T[] {
  const out = [...rows];
  const desc = (get: (r: T) => number | null) => (a: T, b: T) => {
    const x = get(a);
    const y = get(b);
    if (x === null && y === null) return a.rank - b.rank;
    if (x === null) return 1;
    if (y === null) return -1;
    return y - x || a.rank - b.rank;
  };
  if (sort === "name") return out.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.rank - b.rank);
  if (sort === "date") return out.sort(desc((r) => (r.completedAt ? Date.parse(r.completedAt) : null)));
  if (sort !== "score" && Object.hasOwn(rows[0]?.scores ?? {}, sort)) return out.sort(desc((r) => r.scores[sort]));
  return out.sort((a, b) => a.rank - b.rank);
}
