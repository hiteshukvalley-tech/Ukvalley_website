// Counted words in plain English: "1 try", "2 tries", "0 emails". Client-safe and pure (unit-tested).

/** The plural of a few irregular words used in the panel; others get an "s". */
const IRREGULAR: Record<string, string> = { try: "tries", retry: "retries", entry: "entries", reply: "replies", person: "people", day: "days" };

/** The word for `n` of it: plural("try", 1) → "try", plural("try", 3) → "tries". `many` overrides the plural form. */
export function plural(word: string, n: number, many?: string): string {
  if (n === 1 || n === -1) return word;
  if (many) return many;
  if (IRREGULAR[word]) return IRREGULAR[word];
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

/** The count with its word: countOf(1, "try") → "1 try", countOf(4, "try") → "4 tries". */
export const countOf = (n: number, word: string, many?: string) => `${n} ${plural(word, n, many)}`;
