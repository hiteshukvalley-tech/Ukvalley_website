import "server-only";
import { builtInRecords, getCareerForAdmin } from "@/lib/careers-store";
import { formatExperience } from "@/lib/careers-shared";
import { planInterview, type InterviewContext, type InterviewPlan } from "./ai";
import { fixedQuestionsFor } from "./question-set-store";
import { makeLimiter } from "./rate-limit";
import { settingsForJob } from "./settings-store";
import type { AiInterviewSettings, ExperienceType } from "./types";

// "Preview questions" and the fixed question set's "Generate draft" (GrowthValley's
// AiPreviewModal / AiQuestionSet): the planner in ai.ts, read-only, for a job (or the
// default settings) and a candidate type, without a candidate or resume. Nothing is saved.

// Each preview is one paid AI request: 20 an hour per HR user.
const limited = makeLimiter(60 * 60_000, 20);
export class PreviewLimit extends Error {}

const lines = (s: unknown) => (Array.isArray(s) ? s.map(String) : String(s ?? "").split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);

/**
 * `useFixed`: the job's approved fixed question set is used as the interview would (the preview
 * shows it); off for "Generate draft", which writes new AI questions for HR to edit.
 */
export async function previewPlan(o: { careerSlug: string | null; experienceType: ExperienceType; by: string; useFixed?: boolean }): Promise<{ plan: InterviewPlan; settings: AiInterviewSettings; jobTitle: string }> {
  if (limited(o.by)) throw new PreviewLimit("Too many AI drafts and previews this hour. Please try again later.");
  const [settings, career, fixed] = await Promise.all([
    settingsForJob(o.careerSlug),
    o.careerSlug ? getCareerForAdmin(o.careerSlug).then((c) => c ?? builtInRecords.find((b) => b.slug === o.careerSlug) ?? null) : null,
    o.useFixed && o.careerSlug ? fixedQuestionsFor(o.careerSlug) : null,
  ]);
  const jobTitle = career?.role ?? "";
  const ctx: InterviewContext = {
    position: jobTitle || "A role at the company (default settings)",
    experienceType: o.experienceType,
    job: career
      ? {
          summary: String(career.summary ?? ""),
          responsibilities: lines(career.responsibilities),
          requirements: lines(career.requirements),
          qualifications: lines(career.qualifications),
          experienceText: formatExperience(career.experienceMin, career.experienceMax),
        }
      : null,
    candidate: { experience: o.experienceType === "fresher" ? "Fresher" : "Several years", currentCompany: "", skills: "", education: "", coverLetter: "" },
    resumePdf: null,
    config: settings,
    candidateFirstName: "",
  };
  return { plan: await planInterview(ctx, { fixed }), settings, jobTitle };
}
