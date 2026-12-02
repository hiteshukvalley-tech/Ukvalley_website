import type { Career } from "./site-data";
import {
  DEFAULT_HIRING_PROCESS, EXPERIENCE_YEARS_MAX, HIRING_STEPS_MAX, isIsoDate, isJobMode, isJobType, todayInIndia,
  type HiringStep,
} from "./careers-shared.ts";
import { cleanJobList, cleanJobText } from "./job-text.ts";

/** "Short intro" (the line under the role title in the open-roles list) and the most it may hold. */
export const SHORT_INTRO_MAX = 400;
/** "Job page intro" (under the title at the top of the job page; blank = the short intro). */
export const PAGE_INTRO_MAX = 500;
/** Limits of the job editor (as GrowthValley's careerValidator.js). */
export const LOCATION_MAX = 120;
export const SLUG_MAX = 140;
/** "About the role": up to 50 lines, 20,000 characters in all. */
export const ABOUT_CHARS = 20000;
/** Responsibilities, Required skills, Qualifications and Perks: no practical limit on a line. */
export const OPEN_LINE_CHARS = 2000;
/** A hiring stage line ("Title | what happens"). */
export const STEP_LINE_CHARS = 300;

/**
 * The two intros (as GrowthValley's job editor: short / summary). Roles saved before them have
 * neither: the short intro then is the first line of "About the role" (careers-store.ts).
 */
export type CareerIntros = { short?: string; intro?: string };
/** What the public pages get for a role. */
export type PublicCareer = Career & CareerIntros;

/** The first paragraph of "About the role", cut to the short intro's length (roles saved before the intros). */
export function shortFromAbout(about: string): string {
  const first = String(about ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  return first.length > SHORT_INTRO_MAX ? `${first.slice(0, SHORT_INTRO_MAX - 1).trimEnd()}…` : first;
}

export type FieldErrors = Record<string, string>;

/** Editable fields as the form submits them (all strings). */
export type CareerValues = {
  role: string;
  slug: string;
  location: string;
  /** Full-time / Part-time / Freelancing / Internship */
  type: string;
  /** Remote / Hybrid / On-site */
  mode: string;
  /** whole years */
  experienceMin: string;
  /** whole years; blank means "min+ years" */
  experienceMax: string;
  /** YYYY-MM-DD */
  postedAt: string;
  /** "About the role" (one paragraph per line) */
  summary: string;
  /** "Short intro": the line under the role title in the open-roles list */
  short: string;
  /** "Job page intro": under the role title on the job page (blank = the short intro) */
  intro: string;
  /** one per line */
  responsibilities: string;
  /** "Required skills", one per line */
  requirements: string;
  /** one per line; optional */
  qualifications: string;
  /** one per line */
  perks: string;
  /** one step per line: "Title | what happens" */
  hiringProcess: string;
  /** "on" when the role is published (status "open"), otherwise "" */
  published: string;
  /** "on" when the role is closed (hidden, takes no applications), otherwise "" */
  closed: string;
  /** Optional extras (GrowthValley's job editor). */
  department: string;
  /** free text shown on the job page */
  salary: string;
  /** "month" | "year" */
  salaryPeriod: string;
  /** whole rupees (commas allowed while typing) */
  salaryMin: string;
  salaryMax: string;
  /** one per line */
  skills: string;
  /** one per line */
  learn: string;
};

const processToText = (steps: HiringStep[] | undefined) => (steps ?? []).map((s) => `${s.title} | ${s.desc}`).join("\n");

export const emptyCareerValues = (): CareerValues => ({
  role: "", slug: "", location: "India", type: "Full-time", mode: "Remote",
  experienceMin: "", experienceMax: "", postedAt: todayInIndia(), summary: "", short: "", intro: "",
  responsibilities: "", requirements: "", qualifications: "", perks: "",
  hiringProcess: processToText(DEFAULT_HIRING_PROCESS), published: "on", closed: "",
  department: "", salary: "", salaryPeriod: "month", salaryMin: "", salaryMax: "", skills: "", learn: "",
});

/** Stored shape: the public career fields plus admin bookkeeping. */
export type CareerRecord = PublicCareer & {
  published: boolean;
  /** GrowthValley's "Closed" status: hidden from the site and takes no applications (only when not published). */
  closed?: boolean;
  order: number;
};

/** What the form produces: `order` is assigned by the store. */
export type CareerInput = Omit<CareerRecord, "order">;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FIELDS = [
  "role", "slug", "location", "type", "mode", "experienceMin", "experienceMax", "postedAt",
  "summary", "short", "intro", "responsibilities", "requirements", "qualifications", "perks", "hiringProcess",
  "department", "salary", "salaryPeriod", "salaryMin", "salaryMax", "skills", "learn",
] as const;

export function readCareerValues(formData: FormData): CareerValues {
  // The Status choice (Published / Draft / Closed); forms without it send the Published checkbox.
  const status = String(formData.get("jobStatus") ?? "");
  const out = (
    status === "open" || status === "draft" || status === "closed"
      ? { published: status === "open" ? "on" : "", closed: status === "closed" ? "on" : "" }
      : { published: formData.get("published") ? "on" : "", closed: "" }
  ) as CareerValues;
  for (const f of FIELDS) out[f] = String(formData.get(f) ?? "").trim();
  out.slug = out.slug.toLowerCase();
  return out;
}

const lines = (raw: string) => raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function toCareerValues(c: CareerRecord): CareerValues {
  return {
    role: c.role, slug: c.slug, location: c.location, type: c.type, mode: c.mode,
    experienceMin: String(c.experienceMin),
    experienceMax: c.experienceMax === undefined ? "" : String(c.experienceMax),
    postedAt: c.postedAt,
    summary: c.summary,
    short: c.short ?? "",
    intro: c.intro ?? "",
    // Lists may be missing on older or imported openings: an empty box, never a crash of the edit page.
    responsibilities: (c.responsibilities ?? []).join("\n"),
    requirements: (c.requirements ?? []).join("\n"),
    qualifications: (c.qualifications ?? []).join("\n"),
    perks: (c.perks ?? []).join("\n"),
    hiringProcess: processToText(c.hiringProcess),
    published: c.published ? "on" : "",
    closed: !c.published && c.closed ? "on" : "",
    department: c.department ?? "",
    salary: c.salary ?? "",
    salaryPeriod: c.salaryPeriod === "year" ? "year" : "month",
    salaryMin: c.salaryMin ? String(c.salaryMin) : "",
    salaryMax: c.salaryMax ? String(c.salaryMax) : "",
    skills: (c.skills ?? []).join("\n"),
    learn: (c.learn ?? []).join("\n"),
  };
}

/** "4,80,000" / "₹ 480000" → "480000" (the salary boxes accept commas while typing). */
export const rupeesText = (x: string) => String(x ?? "").replace(/[₹,\s]/g, "");

const WHOLE_NUMBER = /^\d{1,2}$/;

export function validateCareer(
  v: CareerValues,
  { requireSlug }: { requireSlug: boolean }
): { ok: true; value: CareerInput } | { ok: false; errors: FieldErrors } {
  const e: FieldErrors = {};

  // No field is mandatory: a blank one is saved with a sensible default
  // (role "Untitled role", location "India", 0 years, today's date) or left out.
  const text = (k: keyof CareerValues, label: string, max: number) => {
    if (v[k].length > max) e[k] = `${label} must be ${max} characters or fewer.`;
  };
  // Text pasted from Word, ChatGPT or job boards is tidied first (job-text.ts, as GrowthValley):
  // no bullet marks, numbers, markdown or section headings inside the lists and texts.
  v = { ...v, role: cleanJobText(v.role), department: cleanJobText(v.department), short: cleanJobText(v.short), intro: cleanJobText(v.intro) };
  text("role", "Role", 150);
  text("location", "Location", LOCATION_MAX);
  text("short", "Short intro", SHORT_INTRO_MAX);
  text("intro", "Job page intro", PAGE_INTRO_MAX);
  // "About the role": one paragraph per line, up to 50, no character limit.
  // Blank lines are dropped so the job page shows one tidy paragraph per line.
  const summaryLines = lines(cleanJobText(v.summary, { multiline: true }));
  if (summaryLines.length > 50) e.summary = "Use 50 lines or fewer.";
  else if (v.summary.length > ABOUT_CHARS) e.summary = `About the role must be ${ABOUT_CHARS.toLocaleString("en-IN")} characters or fewer.`;
  const summary = summaryLines.join("\n");
  const role = v.role || "Untitled role";
  const location = v.location || "India";

  // The slug is made from the role name when left blank (see the create action).
  if (requireSlug && v.slug) {
    if (v.slug.length > SLUG_MAX) e.slug = `Slug must be ${SLUG_MAX} characters or fewer.`;
    else if (!SLUG.test(v.slug)) e.slug = "Use lowercase letters, numbers and single hyphens only.";
  }

  const mode = isJobMode(v.mode) ? v.mode : "Remote";
  const type = isJobType(v.type) ? v.type : "Full-time";

  // Blank means 0 years (freshers welcome).
  let experienceMin = 0;
  if (!v.experienceMin) experienceMin = 0;
  else if (!WHOLE_NUMBER.test(v.experienceMin) || +v.experienceMin > EXPERIENCE_YEARS_MAX) {
    e.experienceMin = `Enter whole years from 0 to ${EXPERIENCE_YEARS_MAX}.`;
  } else experienceMin = +v.experienceMin;

  let experienceMax: number | undefined;
  if (v.experienceMax) {
    if (!WHOLE_NUMBER.test(v.experienceMax) || +v.experienceMax > EXPERIENCE_YEARS_MAX) {
      e.experienceMax = `Enter whole years up to ${EXPERIENCE_YEARS_MAX}, or leave it blank.`;
    } else if (!e.experienceMin && +v.experienceMax < experienceMin) {
      e.experienceMax = "Maximum can't be less than the minimum.";
    } else experienceMax = +v.experienceMax;
  }

  let postedAt = todayInIndia();
  if (v.postedAt) {
    if (!isIsoDate(v.postedAt)) e.postedAt = "Enter a valid date.";
    else if (v.postedAt > todayInIndia()) e.postedAt = "The published date can't be in the future.";
    else postedAt = v.postedAt;
  }

  // Every list is optional; an empty one is simply not shown on the job page.
  // Up to 50 lines each, with no practical character limit on a line (2,000, as GrowthValley).
  const list = (k: "responsibilities" | "requirements" | "qualifications" | "perks", max: number) => {
    const items = cleanJobList(lines(v[k]), k);
    if (items.length > max) e[k] = `Use ${max} lines or fewer.`;
    else if (items.some((l) => l.length > OPEN_LINE_CHARS)) e[k] = `Each line must be ${OPEN_LINE_CHARS} characters or fewer.`;
    return items;
  };
  const responsibilities = list("responsibilities", 50);
  const requirements = list("requirements", 50);
  const qualifications = list("qualifications", 50);
  const perks = list("perks", 50);

  // Optional too: left empty, the job page shows the standard hiring process.
  // "Title | what happens"; a line without "|" is a title on its own.
  const hiringProcess: HiringStep[] = [];
  const steps = lines(v.hiringProcess);
  if (steps.length > HIRING_STEPS_MAX) e.hiringProcess = `Use ${HIRING_STEPS_MAX} steps or fewer.`;
  else {
    for (const [i, line] of steps.entries()) {
      const at = line.indexOf("|");
      const title = (at < 0 ? line : line.slice(0, at)).trim();
      const desc = at < 0 ? "" : line.slice(at + 1).trim();
      if (!title && !desc) continue;
      if (line.length > STEP_LINE_CHARS) {
        e.hiringProcess = `Step ${i + 1}: the line must be ${STEP_LINE_CHARS} characters or fewer.`;
        break;
      }
      hiringProcess.push({ title: title || `Step ${i + 1}`, desc });
    }
  }

  // Extras (GrowthValley's job editor): department, salary text, the salary range
  // the Apply form checks expectations against, skill tags and "What you'll learn".
  text("department", "Department", 80);
  text("salary", "Salary", 80);
  const salaryPeriod: "month" | "year" = v.salaryPeriod === "year" ? "year" : "month";
  const per = salaryPeriod === "month" ? "monthly" : "yearly";
  const sMin = rupeesText(v.salaryMin);
  const sMax = rupeesText(v.salaryMax);
  const RUPEES = /^\d{1,10}$/;
  let salaryMin: number | undefined;
  let salaryMax: number | undefined;
  if (sMin && (!RUPEES.test(sMin) || +sMin < 1000)) e.salaryMin = `Enter the ${per} amount in rupees, e.g. ${salaryPeriod === "month" ? "25000" : "300000"}.`;
  else if (sMin) salaryMin = +sMin;
  if (sMax && (!RUPEES.test(sMax) || +sMax < 1000)) e.salaryMax = `Enter the ${per} amount in rupees, e.g. ${salaryPeriod === "month" ? "30000" : "600000"}.`;
  else if (sMin && !sMax && !e.salaryMin) e.salaryMax = "Add the maximum too: the form checks expectations against it.";
  else if (sMax && salaryMin !== undefined && +sMax < salaryMin) e.salaryMax = "Maximum can't be less than the minimum.";
  else if (sMax) salaryMax = +sMax;
  const skills = cleanJobList(lines(v.skills), "skills");
  if (skills.length > 30) e.skills = "Use 30 lines or fewer.";
  else if (skills.some((l) => l.length > 80)) e.skills = "Each line must be 80 characters or fewer.";
  const learn = cleanJobList(lines(v.learn), "learn");
  if (learn.length > 50) e.learn = "Use 50 lines or fewer.";
  else if (learn.some((l) => l.length > 300)) e.learn = "Each line must be 300 characters or fewer.";

  if (Object.keys(e).length) return { ok: false, errors: e };
  return {
    ok: true,
    value: {
      slug: v.slug, role, location, type, mode,
      experienceMin, ...(experienceMax === undefined ? {} : { experienceMax }),
      postedAt, summary,
      ...(v.short ? { short: v.short } : {}),
      ...(v.intro ? { intro: v.intro } : {}),
      responsibilities, requirements, ...(qualifications.length ? { qualifications } : {}), perks, hiringProcess,
      published: v.published === "on",
      ...(v.published !== "on" && v.closed === "on" ? { closed: true } : {}),
      ...(v.department ? { department: v.department } : {}),
      ...(v.salary ? { salary: v.salary } : {}),
      ...(salaryMax !== undefined ? { salaryMax, salaryPeriod, ...(salaryMin !== undefined ? { salaryMin } : {}) } : {}),
      ...(skills.length ? { skills } : {}),
      ...(learn.length ? { learn } : {}),
    },
  };
}
