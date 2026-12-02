import { validatePhone } from "./contact-validation.ts";
import { isIsoDate, todayInIndia } from "./careers-shared.ts";
import { fitOf, inrPer, rangeOf, rupeesOf, type SalaryJob, type SalaryPeriod } from "./salary-fit.ts";

// Career application form: limits and checks shared by the website form (in
// the browser) and the /careers/apply endpoint (on the server). Client-safe.

export const NAME_MAX = 100;
export const EMAIL_MAX = 200;
export const PHONE_MAX = 30;
export const LOCATION_MAX = 120;
export const POSITION_MAX = 100;
export const PORTFOLIO_MAX = 300;
export const COVER_LETTER_MAX = 5000;
/** How far ahead the expected joining date may be. */
export const JOINING_MAX_DAYS = 365;

/** The latest joining date the form accepts (YYYY-MM-DD), counted from `today`. */
export function latestJoiningDate(today = todayInIndia()): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + JOINING_MAX_DAYS);
  return d.toISOString().slice(0, 10);
}

/** Resume size limit (PDF or DOCX), as GrowthValley's website form. */
export const RESUME_MAX_BYTES = 5 * 1024 * 1024;

/**
 * A link typed without https:// ("linkedin.com/in/name", "www.site.com") gets it, as
 * GrowthValley's withHttps; anything else is left as typed (and checked as a link).
 */
export const withHttps = (v: string) => {
  const u = String(v ?? "").trim();
  return u && !/^[a-z][a-z\d+.-]*:\/\//i.test(u) && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(u) ? `https://${u}` : u;
};

// Ranges with no overlap (QA #58: "Fresher (0–1 year)" and "1–2 years" both held 1 year) and
// no gaps (QA N11: with "1–2", "3–5", "6–9", 2.5 or 5.5 years fitted nowhere). Each one starts
// where the one before ends, so every amount of experience has exactly one answer.
export const EXPERIENCE_OPTIONS = [
  "Fresher (less than 1 year)",
  "1 to under 3 years",
  "3 to under 6 years",
  "6 to under 10 years",
  "10+ years",
] as const;

/**
 * Answers the form offered before (stored on older applications, shown as saved) and the
 * current option each one is filed under for filters. A form still open in a browser may send them.
 */
export const LEGACY_EXPERIENCE: Readonly<Record<string, (typeof EXPERIENCE_OPTIONS)[number]>> = {
  "Fresher (0–1 year)": "Fresher (less than 1 year)",
  "1–2 years": "1 to under 3 years",
  "2–4 years": "3 to under 6 years",
  "3–5 years": "3 to under 6 years",
  "4–6 years": "3 to under 6 years",
  "6–9 years": "6 to under 10 years",
  "6–10 years": "6 to under 10 years",
};

/** The current option for a stored or sent answer (an older one is mapped), else the text as is. */
export const currentExperience = (v: string): string => LEGACY_EXPERIENCE[v] ?? v;

/** Every stored value an experience filter should match: the option and the older answers filed under it. */
export const experienceValues = (option: string): string[] => [option, ...Object.keys(LEGACY_EXPERIENCE).filter((k) => LEGACY_EXPERIENCE[k] === option)];

/**
 * Hiring stages, in pipeline order. The keys are stored in the database, so an
 * existing key must never be renamed (change its label instead).
 */
export const APPLICATION_STATUSES = [
  "new",
  "reviewing",
  "shortlisted",
  "interview-scheduled",
  "rescheduled",
  "no-show",
  "next-round",
  "on-hold",
  "selected",
  "rejected",
  "offer-issued",
  "offer-accepted",
  "offer-declined",
  "hired",
  "not-joined",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const applicationStatusLabel: Record<ApplicationStatus, string> = {
  new: "New Application",
  reviewing: "Application Under Review",
  shortlisted: "Shortlisted Candidate",
  "interview-scheduled": "Interview Scheduled",
  rescheduled: "Interview Rescheduled",
  "no-show": "Not Appeared for Interview",
  "next-round": "Next Round",
  "on-hold": "On Hold",
  selected: "Selected",
  rejected: "Rejected",
  "offer-issued": "Offer Letter Issued",
  "offer-accepted": "Offer Accepted",
  "offer-declined": "Offer Rejected",
  hired: "Joined",
  "not-joined": "Did Not Join",
};

export const isApplicationStatus = (v: unknown): v is ApplicationStatus =>
  typeof v === "string" && (APPLICATION_STATUSES as readonly string[]).includes(v);

/** The only statuses HR can email the applicant about. */
export const EMAIL_STATUSES = ["shortlisted", "interview-scheduled", "rescheduled", "next-round", "on-hold", "selected", "rejected", "hired"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export const isEmailStatus = (v: unknown): v is EmailStatus =>
  typeof v === "string" && (EMAIL_STATUSES as readonly string[]).includes(v);

/** Statuses whose email carries an interview date, time and venue. */
// "shortlisted" stays here for interviews set before "Interview Scheduled" existed (its emails carried the date).
export const INTERVIEW_STATUSES = ["shortlisted", "interview-scheduled", "rescheduled", "next-round"] as const;
export const isInterviewStatus = (v: unknown): v is (typeof INTERVIEW_STATUSES)[number] =>
  typeof v === "string" && (INTERVIEW_STATUSES as readonly string[]).includes(v);

/** The text fields of an application (the resume is checked separately). */
export type ApplicationInput = {
  name: string;
  email: string;
  phone: string;
  location: string;
  position: string;
  experience: string;
  /**
   * Expected joining date, YYYY-MM-DD; "" when not given (optional).
   * Applications sent before this field existed don't have it.
   */
  joiningDate: string;
  portfolio: string;
  coverLetter: string;
  /**
   * Where they heard about Ukvalley: one of SOURCE_OPTIONS, or "Other: …" with
   * their own words. Applications sent before this field existed don't have it.
   */
  source: string;
  /** Optional details used by the AI interview; missing on applications sent before they existed. */
  currentCompany?: string;
  skills?: string;
  education?: string;
  /** The applicant agreed to interview messages on WhatsApp. */
  whatsappOptIn?: boolean;
  /** The applicant's time zone (IANA name from their browser), for interview times. */
  timeZone?: string;
  /**
   * "Experience & expectations" (as GrowthValley's Apply form). Missing on
   * applications sent before these fields existed.
   */
  noticePeriod?: string;
  /** as typed, e.g. "₹3,00,000" */
  currentSalary?: string;
  /** as shown to HR, e.g. "₹30,000 per month" */
  expectedSalary?: string;
  /** whole rupees, in the role's unit (expectedSalaryPeriod) */
  expectedSalaryAmount?: number;
  expectedSalaryPeriod?: SalaryPeriod;
  /** the candidate ticked "I'm comfortable with up to ₹X" (above the role's maximum) */
  acceptSalaryCap?: boolean;
  experienceSummary?: string;
  expectations?: string;
};

/** Notice period choices (shown to everyone except freshers). */
export const NOTICE_OPTIONS = ["Immediately available", "15 days or less", "30 days", "45 days", "60 days", "90 days", "More than 90 days"] as const;
export const SALARY_TEXT_MAX = 60;
export const LONG_TEXT_MAX = 600;
/** Freshers have no current company, salary or notice period to give. */
export const isFresher = (experience: string | undefined) => /fresher/i.test(experience ?? "");

export const CURRENT_COMPANY_MAX = 120;
export const SKILLS_MAX = 500;
export const EDUCATION_MAX = 300;

/** "How did you hear about Ukvalley?" in the Apply popup. */
export const SOURCE_OPTIONS = [
  "LinkedIn",
  "Naukri.com",
  "Indeed",
  "Company website",
  "Google search",
  "Instagram / Facebook",
  "Friend or employee referral",
  "College / campus placement",
  "Job fair or event",
  "Other",
] as const;
export const SOURCE_OTHER_MAX = 100;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads the text fields from the form, trimmed. A bare "https://" counts as empty. */
export function readApplication(data: FormData): ApplicationInput {
  const get = (k: string) => String(data.get(k) ?? "").trim();
  const portfolio = get("portfolio");
  const source = get("source");
  const other = get("sourceOther").replace(/\s+/g, " ");
  return {
    name: get("name").replace(/\s+/g, " "),
    email: get("email").toLowerCase(),
    phone: get("phone"),
    location: get("location"),
    position: get("position").replace(/\s+/g, " "),
    // An older option (a form left open before the change) is saved as today's equivalent.
    experience: currentExperience(get("experience")),
    joiningDate: get("joiningDate"),
    portfolio: /^https?:\/\/$/i.test(portfolio) ? "" : withHttps(portfolio),
    coverLetter: get("coverLetter"),
    // "Other" carries the applicant's own words: "Other: a WhatsApp group"
    source: source === "Other" ? (other ? `Other: ${other}` : "Other") : source,
    currentCompany: get("currentCompany").replace(/\s+/g, " "),
    skills: get("skills").replace(/\s+/g, " "),
    education: get("education").replace(/\s+/g, " "),
    whatsappOptIn: data.get("whatsappOptIn") === "on",
    // Checked (and replaced with India time when unknown) on the server.
    timeZone: get("timeZone").slice(0, 64),
    noticePeriod: get("noticePeriod"),
    currentSalary: get("currentSalary").replace(/\s+/g, " "),
    expectedSalary: get("expectedSalary").replace(/\s+/g, " "),
    acceptSalaryCap: data.get("acceptSalaryCap") === "on" || data.get("acceptSalaryCap") === "1",
    experienceSummary: get("experienceSummary"),
    expectations: get("expectations"),
  };
}

/**
 * The expected salary as an amount in the role's unit, and how it fits the
 * role's range. `period` is the role's (open roles without a range: per year).
 */
export function salaryOf(v: Pick<ApplicationInput, "expectedSalary" | "acceptSalaryCap">, job?: SalaryJob | null) {
  const range = rangeOf(job);
  const period: SalaryPeriod = range?.period ?? (job?.salaryPeriod === "month" ? "month" : "year");
  const amount = rupeesOf(v.expectedSalary);
  const fit = fitOf(job, amount, !!v.acceptSalaryCap);
  return { amount, period, range, fit };
}

export function validateApplication(v: ApplicationInput, opts: { salary?: SalaryJob | null } = {}): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.name.length < 2) e.name = "Please enter your full name.";
  else if (v.name.length > NAME_MAX) e.name = `Name must be ${NAME_MAX} characters or fewer.`;
  // Letters in any script, with spaces, dots, apostrophes and hyphens (QA: "1234 @@" was accepted).
  else if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(v.name) || !/\p{L}{2}/u.test(v.name)) e.name = "Use letters only (spaces, dots, apostrophes and hyphens are fine).";

  if (!EMAIL.test(v.email) || v.email.length > EMAIL_MAX) e.email = "Enter a valid email address.";

  if (!v.phone) e.phone = "Please enter your phone number.";
  else e.phone = validatePhone(v.phone) ?? (v.phone.length > PHONE_MAX ? "Phone number is too long." : "");
  if (!e.phone) delete e.phone;

  if (!v.location) e.location = "Please enter your current location.";
  else if (v.location.length < 2) e.location = "Location is too short: enter your city.";
  else if (v.location.length > LOCATION_MAX) e.location = `Location must be ${LOCATION_MAX} characters or fewer.`;

  if (v.position.length < 2) e.position = "Select the position you're applying for.";
  else if (v.position.length > POSITION_MAX) e.position = `Position must be ${POSITION_MAX} characters or fewer.`;

  if (!(EXPERIENCE_OPTIONS as readonly string[]).includes(currentExperience(v.experience))) e.experience = "Select your years of experience.";

  if (v.joiningDate) {
    const today = todayInIndia();
    if (!isIsoDate(v.joiningDate)) e.joiningDate = "Pick a valid date (or leave it empty).";
    else if (v.joiningDate < today) e.joiningDate = "The joining date can't be in the past.";
    else if (v.joiningDate > latestJoiningDate(today)) e.joiningDate = "Pick a date within the next 12 months.";
  }

  if (v.portfolio) {
    let ok = false;
    try {
      const url = new URL(v.portfolio);
      ok = (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".");
    } catch {}
    if (!ok) e.portfolio = "Enter a full link starting with https:// (or leave it empty).";
    else if (v.portfolio.length > PORTFOLIO_MAX) e.portfolio = `Link must be ${PORTFOLIO_MAX} characters or fewer.`;
  }

  if (v.coverLetter.length > COVER_LETTER_MAX) e.coverLetter = `Cover letter must be ${COVER_LETTER_MAX} characters or fewer.`;
  if ((v.currentCompany ?? "").length > CURRENT_COMPANY_MAX) e.currentCompany = `Use ${CURRENT_COMPANY_MAX} characters or fewer.`;
  if ((v.skills ?? "").length > SKILLS_MAX) e.skills = `Use ${SKILLS_MAX} characters or fewer.`;
  if ((v.education ?? "").length > EDUCATION_MAX) e.education = `Use ${EDUCATION_MAX} characters or fewer.`;

  // Experience & expectations (GrowthValley's rules): notice period for everyone
  // except freshers, the expected salary from everyone, in rupees, in the role's unit.
  if (v.noticePeriod !== undefined || v.expectedSalary !== undefined) {
    const fresher = isFresher(v.experience);
    if (!fresher && v.experience && !v.noticePeriod) e.noticePeriod = "Select your notice period.";
    else if (v.noticePeriod && !(NOTICE_OPTIONS as readonly string[]).includes(v.noticePeriod)) e.noticePeriod = "Select one of the listed options.";
    if ((v.currentSalary ?? "").length > SALARY_TEXT_MAX) e.currentSalary = `Use ${SALARY_TEXT_MAX} characters or fewer.`;
    const s = salaryOf(v, opts.salary);
    if (!(v.expectedSalary ?? "").trim()) e.expectedSalary = "Enter your expected salary.";
    else if (s.amount === null || s.amount < 1000) {
      e.expectedSalary = s.period === "month" ? "Enter the monthly amount in rupees, e.g. 30000." : "Enter the yearly amount in rupees, e.g. 400000.";
    } else if (s.fit === "above" && opts.salary) {
      e.expectedSalary = `To continue, tick the box to confirm you are comfortable with up to ${inrPer(s.range!.max, s.range!.period)}, or lower your expected salary.`;
    }
    if ((v.experienceSummary ?? "").length > LONG_TEXT_MAX) e.experienceSummary = `Use ${LONG_TEXT_MAX} characters or fewer.`;
    if ((v.expectations ?? "").length > LONG_TEXT_MAX) e.expectations = `Use ${LONG_TEXT_MAX} characters or fewer.`;
  }

  if (!v.source) e.source = "Tell us how you heard about Ukvalley.";
  else if (v.source === "Other") e.sourceOther = "Tell us where you heard about us.";
  else if (v.source.startsWith("Other: ")) {
    if (v.source.length > "Other: ".length + SOURCE_OTHER_MAX) e.sourceOther = `Use ${SOURCE_OTHER_MAX} characters or fewer.`;
  } else if (!(SOURCE_OPTIONS as readonly string[]).includes(v.source)) e.source = "Select one of the listed options.";
  return e;
}

/** True when `position` is one of the open roles' titles (ignoring case and extra spaces). */
export function isOpenPosition(position: string, titles: readonly string[]): boolean {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const p = norm(String(position ?? ""));
  return !!p && titles.some((t) => norm(t) === p);
}

/**
 * Resume kinds the Apply form takes: checked by content (magic bytes), not only by name (as GrowthValley).
 * PDF and Word .docx only (QA #59): HR's résumé viewer shows both on the page (a .docx through
 * mammoth, resume-preview.ts), but an old Word .doc (before 2007) can only be downloaded.
 * Résumés already saved as .doc stay downloadable.
 */
export const RESUME_TYPES = [
  { ext: ".pdf", mime: "application/pdf", test: (b: Uint8Array) => b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d },
  { ext: ".docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", test: (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b },
] as const;
export const RESUME_ACCEPT = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/** Shown when an old Word .doc is chosen. */
export const RESUME_DOC_MESSAGE = "Old Word .doc files aren't accepted. Save your resume as PDF (or .docx) and upload that.";

/** Checks the chosen resume's name and size (the server also checks its bytes: resumeKind). */
export function resumeError(file: { name: string; size: number; type?: string } | null | undefined): string | undefined {
  if (!file || file.size === 0) return "Please upload your resume (PDF or DOCX).";
  if (/\.doc$/i.test(file.name)) return RESUME_DOC_MESSAGE;
  if (!RESUME_TYPES.some((t) => file.name.toLowerCase().endsWith(t.ext))) return "Resume must be a PDF or DOCX file.";
  if (file.size > RESUME_MAX_BYTES) return `Resume must be ${RESUME_MAX_BYTES / 1024 / 1024} MB or smaller.`;
  return undefined;
}

/**
 * The resume's real type from its name and first bytes ({ ext, mime }), or the message to show
 * when the file is not what its name says (the extension and browser type can be faked).
 */
export function resumeKind(name: string, bytes: Uint8Array): { ext: string; mime: string } | { error: string } {
  const byName = RESUME_TYPES.find((t) => name.toLowerCase().endsWith(t.ext));
  if (!byName) return { error: /\.doc$/i.test(name) ? RESUME_DOC_MESSAGE : "Resume must be a PDF or DOCX file." };
  if (!byName.test(bytes)) return { error: `That file isn't a valid ${byName.ext.slice(1).toUpperCase()}. Please upload your resume as a PDF or DOCX file.` };
  return { ext: byName.ext, mime: byName.mime };
}

/** What POST /careers/apply answers. */
export type ApplyResult =
  | { ok: true }
  | { ok: false; kind: "invalid"; errors: Record<string, string> }
  | { ok: false; kind: "duplicate" | "limited" | "unavailable" | "too-large"; message: string }
  /** The role was closed (moved to drafts or deleted): send the visitor to `redirectTo`. */
  | { ok: false; kind: "closed"; message: string; redirectTo: string };

/** Message shown when someone applies for a role that is no longer open. */
export const ROLE_CLOSED_MESSAGE = "This job opening is closed now. Taking you to our current openings…";

/** The Careers page with the "this opening is closed" notice for `slug`. */
export const closedRoleHref = (slug?: string) =>
  slug ? `/careers?closed=${encodeURIComponent(slug)}#open-roles` : "/careers?closed=1#open-roles";

/** True when the bytes start like a PDF ("%PDF-"). */
export const looksLikePdf = (b: Uint8Array) =>
  b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;

/** Name particles kept in small letters inside a name ("Anne de Souza"), not as its first word. */
const NAME_PARTICLES = new Set(["de", "da", "das", "di", "du", "del", "della", "der", "den", "van", "von", "la", "le", "bin", "binti"]);

/** "kumar" → "Kumar", "anne-marie" → "Anne-Marie", "d'souza" → "D'Souza", "m.p." → "M.P." */
const capWord = (w: string) => w.toLowerCase().replace(/(^|[\s'’.-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());

/**
 * Names and places tidied on save and shown tidy (QA: "sakshi bhansali", "AnshikaOjha", "NASHIK"):
 * - a word all in small letters gets a capital ("sakshi" → "Sakshi"; "de" inside a name stays small);
 * - a word all in capitals gets small letters after the first when the whole text is in capitals or the
 *   word has 4+ letters ("NASHIK" → "Nashik"; "M.P." and "MH" stay);
 * - two words typed together get their space back ("AnshikaOjha" → "Anshika Ojha"; "McKenzie" stays);
 * - spaces and commas are tidied ("pune,Maharashtra" → "Pune, Maharashtra").
 * A word with its own mix of capitals ("McKenzie", "DeSouza") is kept as typed.
 */
export function tidyName(name: string): string {
  const n = String(name ?? "").replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").replace(/,\s*$/, "").trim();
  if (!n) return n;
  const shouting = n === n.toUpperCase();
  const words = n.split(" ").flatMap((w) => {
    // Two words joined: each part a capital and 2+ small letters ("AnshikaOjha", "anshikaOjha"); not Mc/Mac names.
    const parts = w.split(/(?<=\p{Ll})(?=\p{Lu})/u);
    if (parts.length > 1 && parts.every((p) => /^\p{L}\p{Ll}{2,}$/u.test(p)) && !/^ma?c$/i.test(parts[0])) return parts;
    return [w];
  });
  return words
    .map((w, i) => {
      const letters = w.replace(/[^\p{L}]/gu, "");
      if (!letters) return w;
      if (w === w.toLowerCase()) return i > 0 && NAME_PARTICLES.has(w) ? w : capWord(w);
      if (w === w.toUpperCase()) return shouting || letters.length >= 4 ? capWord(w) : w;
      // Mixed: a capital first and small letters after it is already right; anything else is kept as typed.
      return w;
    })
    .join(" ");
}

/**
 * One format for Indian mobiles: "+91 " and the 10 digits together ("+91 9265438214"), whether typed
 * "9265438214", "+919265438214", "09265438214", "0091 92654 38214" or "+91 92654-38214"; searching the
 * plain number still finds it. Numbers from other countries keep their own grouping ("+1 416 555 0199"),
 * with single spaces.
 */
export function tidyPhone(phone: string): string {
  const p = String(phone ?? "").trim().replace(/\s+/g, " ");
  const digits = p.replace(/\D/g, "");
  const intl = p.startsWith("+") || p.startsWith("00");
  if (intl && !/^(\+|00)\s*91/.test(p)) return p.startsWith("00") ? `+${p.slice(2).trimStart()}` : p;
  const noPrefix = intl ? digits.replace(/^(00)?91/, "") : digits;
  const local = noPrefix.length === 12 && noPrefix.startsWith("91") ? noPrefix.slice(2) : noPrefix.length === 11 && noPrefix.startsWith("0") ? noPrefix.slice(1) : noPrefix;
  return /^[6-9]\d{9}$/.test(local) ? `+91 ${local}` : p;
}

/** The last 10 digits of a phone number: the same mobile however it was typed ("" when shorter than 8). */
export const phoneKey = (phone: string) => {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-10) : "";
};

/**
 * A file's extension said twice ("Asha_Resume.pdf.pdf": Windows hides one, so people add another)
 * becomes one. Pure.
 */
export function oneExtension(name: string): string {
  return String(name ?? "").replace(/(\.(?:pdf|docx?))(?:\s*\1)+$/i, "$1");
}
