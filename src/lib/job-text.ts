// Tidies job text pasted from Word, ChatGPT, PDFs or other job boards, so the job page shows it
// properly (port of GrowthValley's utils/jobText.js): the page draws its own ticks / bullets and
// headings, so list lines must not carry their own numbers, bullet marks, markdown or a section
// heading ("Key Responsibilities"). Used when a job is saved (careers-validation.ts), when jobs
// are read (careers-store.ts: old jobs show clean too) and on AI-written text (the job details
// generator). Pure.

// A list marker at the start of a line: "- ", "• ", "* ", "1. ", "2) ", "(3) ", "a) ", "ii. ".
// Letters only in lowercase, so "B. Com" or "M. Sc" stay. Text that starts with a number
// ("0–2 years…", "3+ years…", "10 years…") is kept whole.
const MARKER = /^(?:[-–—•*·▪●◦►➤✓✔☑→]\s*|\(?(?:\d{1,2}|[a-h]|[ivx]{1,4})[.)]\s+)/;

export const stripBullet = (line: unknown): string => {
  let s = String(line ?? "").trim();
  // Twice, for "1. - Text" or "• 1) Text".
  for (let i = 0; i < 2; i += 1) s = s.replace(MARKER, "").trim();
  return s;
};

// Markdown emphasis and headings: **bold**, __bold__, *italic*, `code`, "## Heading".
export const stripMarkdown = (text: unknown): string =>
  String(text ?? "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*{2,}|_{2,}/g, "");

// Section names that are headings, not items, when they appear as a line of a list.
const HEADINGS = [
  "key responsibilities", "responsibilities", "roles and responsibilities", "roles & responsibilities", "job responsibilities", "duties",
  "requirements", "job requirements", "required skills", "skills required", "key skills", "skills", "skill tags", "technical skills", "soft skills",
  "qualifications", "qualification", "education", "eligibility", "preferred qualifications", "what we are looking for", "what we're looking for",
  "perks", "benefits", "perks and benefits", "perks & benefits", "what we offer", "why join us",
  "what you'll learn", "what you will learn", "learning", "hiring process", "about the role", "job description", "job summary",
];
const isHeading = (line: string) => {
  const t = line.toLowerCase().replace(/[’']/g, "'").replace(/[:\-–—\s]+$/, "").trim();
  return HEADINGS.includes(t);
};

/** One list (responsibilities, requirements, skills…): markers, markdown and heading lines removed. */
export const cleanJobList = (list: unknown, key?: string): string[] =>
  (Array.isArray(list) ? list : [])
    .map((l) => stripBullet(stripMarkdown(l)).replace(/\s+/g, " ").trim())
    .map((l) => (key === "skills" ? l.replace(/[.;,]+$/, "") : l))
    .filter((l) => l && !isHeading(l));

/** "About the role" and the one-line texts: markdown removed, bullet marks taken off each line. */
export const cleanJobText = (text: unknown, { multiline = false }: { multiline?: boolean } = {}): string => {
  const s = stripMarkdown(text);
  if (!multiline) return s.replace(/\s+/g, " ").trim();
  return s
    .split(/\r?\n/)
    .map((l) => stripBullet(l).replace(/[ \t]+/g, " ").trim())
    .filter((l) => l && !isHeading(l))
    .join("\n");
};

// Ukvalley's field names: lists and one-line texts of a career role.
const LIST_KEYS = ["responsibilities", "requirements", "skills", "learn", "benefits", "qualifications", "hiringProcess", "niceToHave", "perks"];
const TEXT_KEYS = ["role", "title", "department", "short", "summary", "intro"];
const MULTILINE_KEYS = ["about"];

/** A whole job (plain object or the fields being saved): only the fields present are changed. */
export function cleanJob<T extends Record<string, unknown>>(job: T): T {
  const out: Record<string, unknown> = { ...job };
  for (const k of TEXT_KEYS) if (typeof out[k] === "string") out[k] = cleanJobText(out[k]);
  for (const k of MULTILINE_KEYS) if (typeof out[k] === "string") out[k] = cleanJobText(out[k], { multiline: true });
  for (const k of LIST_KEYS) {
    const v = out[k];
    // A list of strings only (the hiring process is a list of { title, desc } steps: kept as is).
    if (Array.isArray(v) && v.every((x) => typeof x === "string")) out[k] = cleanJobList(v, k);
  }
  return out as T;
}

/**
 * AI-written job fields (text, lists one per line) tidied the same way: "summary" (About the role)
 * keeps its lines, the lists lose markers and heading lines, one-line texts are made one line.
 */
export function cleanAiJobFields<T extends Record<string, string | undefined>>(fields: T): T {
  const out: Record<string, string | undefined> = { ...fields };
  for (const [k, v] of Object.entries(out)) {
    if (typeof v !== "string") continue;
    if (k === "summary" || k === "about") out[k] = cleanJobText(v, { multiline: true });
    else if (LIST_KEYS.includes(k)) out[k] = cleanJobList(v.split(/\r?\n/), k).join("\n");
    else out[k] = cleanJobText(v);
  }
  return out as T;
}
