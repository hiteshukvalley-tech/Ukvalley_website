// Salary fit (as GrowthValley's services/salaryFit.js): a job's salary range
// (₹ per month or per year, Careers → role → "Salary range for the application
// form") against the expected salary a candidate types on the Apply form.
//   - Above the role's maximum: the candidate can apply only after ticking
//     "I'm comfortable with up to ₹X" (the form asks; the server checks too).
// Client-safe (used by the Apply form, the admin form and the server).

export type SalaryPeriod = "month" | "year";
export type SalaryRange = { min: number | null; max: number; period: SalaryPeriod };
export type SalaryFit = "within" | "above_accepted";

/** ₹100 crore a year: anything above is a typo. */
export const SALARY_MAX_RUPEES = 1_000_000_000;

/** "₹4,80,000" (Indian digit grouping). */
export const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
/** "₹30,000 per month". */
export const inrPer = (n: number, period: SalaryPeriod) => `${inr(n)} per ${period === "month" ? "month" : "year"}`;

/** "4,80,000" / "₹ 480000" → 480000; null when empty or not a plain amount (as the website form reads it). */
export function rupeesOf(s: unknown): number | null {
  const d = String(s ?? "").replace(/[₹,\s]/g, "");
  return /^\d{1,10}$/.test(d) ? Number(d) : null;
}

const UNIT: Record<string, number> = { l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, lpa: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };

/**
 * Whole rupees from "4,80,000", "₹ 480000", "Rs. 4,80,000.00", 480000 and the
 * usual ways of writing a yearly salary: "4.8 LPA", "4.8 lakh", "5 L", "1.2 cr".
 * Null when empty, NaN when not a sensible amount ("40k", "500", text).
 */
export function parseRupees(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  let n: number;
  if (typeof v === "number") n = Math.round(v);
  else {
    const t = String(v)
      .toLowerCase()
      .replace(/[₹,\s]/g, "")
      .replace(/^(rs\.?|inr)/, "")
      .replace(/\/-$/, "")
      .replace(/(per(year|annum)|\/(year|yr|annum)|p\.?a\.?)$/, "");
    const unit = /^(\d{1,4}(?:\.\d{1,2})?)(l|lacs?|lakhs?|lpa|cr|crores?)$/.exec(t);
    if (unit) n = Math.round(Number(unit[1]) * UNIT[unit[2]]);
    else if (/^\d{1,10}(\.0{1,2})?$/.test(t)) n = Math.round(Number(t));
    else return NaN;
  }
  return n >= 1000 && n <= SALARY_MAX_RUPEES ? n : NaN;
}

const MONTH_WORDS = /(per\s*month|\/\s*m(on)?th?\b|\bp\.?\s?m\.?(?![a-z])|monthly|a\s+month|\bpm\b|\/mo\b|month)/i;
const YEAR_WORDS = /(lpa|lakh|lac|\bl\b|crore|\bcr\b|per\s*(annum|year)|\/\s*(year|yr|annum)|\bp\.?\s?a\.?(?![a-z])|yearly|annual|a\s+year|ctc)/i;
const UNIT_X: Record<string, number> = { k: 1e3, l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5, lpa: 1e5, cr: 1e7, crore: 1e7 };

/**
 * The range written in a role's "Salary" text, for roles whose range boxes were
 * left empty: "15000-30000", "₹15,000 – ₹30,000 per month", "15k-30k/month",
 * "3-5 LPA", "Up to ₹30,000 a month". Without a unit, an amount under
 * ₹2,00,000 is taken as monthly. Null when nothing sensible is found.
 */
export function rangeFromText(text: unknown): SalaryRange | null {
  const t = String(text ?? "").toLowerCase().replace(/[₹,]/g, "").replace(/\brs\.?|\binr\b/g, " ");
  if (!t.trim()) return null;
  const nums = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|lpa|crore|cr|k|l)?(?![a-z])/g)].slice(0, 2);
  if (!nums.length) return null;
  const u2 = nums[nums.length - 1][2] || "";
  const vals = nums.map((m) => Math.round(Number(m[1]) * (UNIT_X[m[2] || u2] || 1)));
  const max = Math.max(...vals);
  const min = vals.length > 1 ? Math.min(...vals) : null;
  if (!(max >= 1000) || max > SALARY_MAX_RUPEES) return null;
  const period: SalaryPeriod = MONTH_WORDS.test(t) ? "month" : YEAR_WORDS.test(t) ? "year" : max < 200000 ? "month" : "year";
  return { min: min && min >= 1000 && min < max ? min : null, max, period };
}

/** What a role carries for the check (all optional: older roles have none). */
export type SalaryJob = { salary?: string; salaryMin?: number | null; salaryMax?: number | null; salaryPeriod?: SalaryPeriod };

/** The range boxes when filled in, else the range read from the "Salary" text; null without one. */
export function rangeOf(job: SalaryJob | null | undefined): SalaryRange | null {
  if (!job) return null;
  if (job.salaryMax) return { min: job.salaryMin || null, max: job.salaryMax, period: job.salaryPeriod === "month" ? "month" : "year" };
  return rangeFromText(job.salary);
}

/** 'within' | 'above_accepted' | 'above' (not accepted) | null (no range or no amount). */
export function fitOf(job: SalaryJob | null | undefined, amount: number | null | undefined, accepted = false): SalaryFit | "above" | null {
  const r = rangeOf(job);
  if (!r || typeof amount !== "number" || !Number.isFinite(amount)) return null;
  if (amount <= r.max) return "within";
  return accepted ? "above_accepted" : "above";
}

/** The note shown when the expectation is above the role's maximum (form and server). */
export function aboveText(job: SalaryJob): string {
  const r = rangeOf(job);
  if (!r) return "";
  const cap = inrPer(r.max, r.period);
  return `The maximum salary offered for this role is ${cap}. You can apply only if you are comfortable with a salary of up to ${cap}.`;
}

/** "₹30,000 a month · ≈ ₹3,60,000 a year (₹3.6 LPA)" under the expected-salary box. */
export function salaryHint(n: number | null, period: SalaryPeriod): string {
  if (!n || !(n >= 1000)) return "";
  const lpa = (x: number) => `₹${(x / 100000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} LPA`;
  return period === "month" ? `${inr(n)} a month · ≈ ${inr(n * 12)} a year (${lpa(n * 12)})` : `${inr(n)} a year · ${lpa(n)} · ≈ ${inr(n / 12)} a month`;
}

/** "₹15,000 – ₹30,000 per month" / "up to ₹30,000 per month". */
export const rangeText = (r: SalaryRange) => `${r.min ? `${inr(r.min)} – ` : "up to "}${inrPer(r.max, r.period)}`;
