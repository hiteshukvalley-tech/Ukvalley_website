import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { integrationKey } from "@/lib/integration-keys";
import { clientCache, withClaudeKeys } from "@/lib/claude-fallback";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";

// AI writing help in the HR panel (as GrowthValley's services/aiService.js), on
// the Claude API with the key from Site settings → API keys (else .env):
//   • generateJobDetails: a job opening's description and lists from its role name
//   • emailAssistant: a chat that writes / rewrites an email to an applicant
// Nothing is sent from here: HR reviews what it wrote and saves / sends it.

const COMPANY = "Ukvalley Technologies";
const ABOUT_COMPANY =
  "Ukvalley Technologies is a software development company based in Nashik, Maharashtra, India (web and mobile apps, custom software, cloud, AI and digital products for businesses).";

export const AI_OFF = "The AI assistant is not set up yet. Add the Anthropic API key in Site settings → API keys.";

export const hrAiConfigured = () => Boolean(integrationKey("ANTHROPIC_API_KEY") || process.env.ANTHROPIC_AUTH_TOKEN?.trim());
const model = () => integrationKey("AI_INTERVIEW_MODEL") || "claude-opus-5-5";

export class HrAiError extends Error {}

// One client per saved key; a refused key falls back to the next one (claude-fallback.ts).
const claudeFor = clientCache({ maxRetries: 2, timeout: 90_000 });

async function ask<T>(opts: { system: string; messages: Anthropic.Beta.BetaMessageParam[]; schema: z.ZodType<T>; effort: "low" | "medium"; maxTokens?: number }): Promise<T> {
  if (!hrAiConfigured()) throw new HrAiError(AI_OFF);
  try {
    const res = await withClaudeKeys(claudeFor, (c) => c.beta.messages.parse({
      model: model(),
      max_tokens: opts.maxTokens ?? 16000,
      output_config: { effort: opts.effort, format: betaZodOutputFormat(opts.schema) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: opts.system,
      messages: opts.messages,
    }));
    if (res.stop_reason === "refusal") throw new HrAiError("The AI assistant could not help with this request. Try rewording it.");
    if (res.stop_reason === "max_tokens") throw new HrAiError("The AI answer was too long. Ask for a shorter version.");
    if (!res.parsed_output) throw new HrAiError("The AI assistant gave an unexpected answer. Please try again.");
    return res.parsed_output as T;
  } catch (e) {
    if (e instanceof HrAiError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new HrAiError("The Claude API key is not valid any more. Enter a new key in Site settings → API keys.");
    if (e instanceof Anthropic.RateLimitError) throw new HrAiError("The AI assistant is busy right now. Please try again in a minute.");
    if (e instanceof Anthropic.APIConnectionError) throw new HrAiError("Could not reach the AI service. Check the server's internet connection and try again.");
    if (e instanceof Anthropic.APIError) throw new HrAiError("The AI assistant could not answer. Please try again.");
    throw new HrAiError(e instanceof Error ? e.message : "The AI request failed.");
  }
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** Like clean, but cut at the last whole word. */
const fit = (s: unknown, max: number) => {
  const t = clean(s, Infinity);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:–—-]+$/, "");
};
/** Plain lines: no list numbers, bullet marks or markdown. */
const plainLine = (s: string) => s.replace(/^\s*(?:[-*•▪◦]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").trim();

// ---------- Job details ----------

const JobSchema = z.object({
  department: z.string().describe("The department this role belongs to, e.g. Engineering, Design, Sales, Human Resources. Under 40 characters."),
  short: z.string().describe("One sentence for the open-roles list, under 200 characters."),
  intro: z.string().describe("Two sentences at the top of the job page, under 400 characters."),
  about: z.array(z.string()).describe('"About the role": 2 to 4 paragraphs, each one item, about the role itself (what the person does, who they work with, what success looks like).'),
  responsibilities: z.array(z.string()).describe("6 to 8 key responsibilities of this role, one sentence each."),
  requirements: z.array(z.string()).describe("6 to 8 required skills / experience for this role, one sentence each. The first one states the experience asked for."),
  qualifications: z.array(z.string()).describe("2 to 4 education / certification lines suited to this role."),
  perks: z.array(z.string()).describe("4 to 6 perks of working at the company."),
  skills: z.array(z.string()).describe("5 to 10 short skill tags for this role (1 to 3 words each)."),
  learn: z.array(z.string()).describe("3 to 5 things the person will learn in this role, under 200 characters each."),
});

/** The fields "Fill details with AI" writes (role basics, salary and hiring process stay HR's). */
export const JOB_AI_FIELDS = ["department", "short", "intro", "summary", "responsibilities", "requirements", "qualifications", "perks", "skills", "learn"] as const;
export type JobAiField = (typeof JOB_AI_FIELDS)[number];

/** Job description content from the role name and basics; every value is text (lists one per line). */
export async function generateJobDetails(job: {
  role: string; location?: string; mode?: string; type?: string; experienceMin?: string; experienceMax?: string; department?: string; salary?: string;
}): Promise<Record<JobAiField, string>> {
  const title = clean(job.role, 150);
  if (!title || /^untitled role$/i.test(title)) throw new HrAiError("Enter the role name first, e.g. React Developer.");
  const exp = job.experienceMin || job.experienceMax ? `${job.experienceMin || 0}${job.experienceMax ? `–${job.experienceMax}` : "+"} years` : "not stated";
  const facts = [
    `Role: ${title}`,
    `Location: ${clean(job.location, 120) || "India"}`,
    `Work mode: ${job.mode || "not stated"}`,
    `Job type: ${job.type || "Full-time"}`,
    `Experience: ${exp}`,
    ...(job.department ? [`Department: ${clean(job.department, 80)}`] : []),
    ...(job.salary ? [`Salary: ${clean(job.salary, 80)}`] : []),
  ].join("\n");
  const out = await ask({
    system: [
      `You write job postings for the careers page of ${COMPANY}. ${ABOUT_COMPANY}`,
      "The role title decides the content. Describe the role the way it is done across the industry, with the responsibilities, skills, tools, languages and qualifications a good candidate for that exact title expects to see.",
      'The careers page already introduces the company, so "About the role" is about the role, not the company.',
      "Write clear, specific, professional Indian-English copy for real candidates. Match the seniority to the experience given. Do not invent a salary, a company size, client names or unusual benefits. Plain text only: no markdown, no bullet characters, no numbering, no emojis.",
    ].join("\n\n"),
    messages: [{ role: "user", content: `Write the job posting content for this opening:\n\n${facts}` }],
    schema: JobSchema,
    effort: "medium",
  });
  const list = (items: string[], lines: number, chars: number) =>
    items.map((l) => fit(plainLine(l), chars)).filter(Boolean).slice(0, lines).join("\n");
  return {
    department: fit(out.department, 80),
    // The two intros (as GrowthValley: short 400, job page intro 500 characters at most).
    short: fit(plainLine(out.short ?? ""), 400),
    intro: fit(plainLine(out.intro ?? ""), 500),
    summary: list(out.about, 50, 20000),
    responsibilities: list(out.responsibilities, 50, 2000),
    requirements: list(out.requirements, 50, 2000),
    qualifications: list(out.qualifications, 50, 2000),
    perks: list(out.perks, 50, 2000),
    skills: list(out.skills, 30, 80),
    learn: list(out.learn, 50, 300),
  };
}

// ---------- Email assistant (chat) ----------

const EmailSchema = z.object({
  reply: z.string().describe("A short chat reply to HR (1–2 sentences): what you wrote or changed, or your answer."),
  subject: z.string().describe("Email subject, under 150 characters."),
  message: z.string().describe('Opening of the email: starts with "Dear <name>," then the paragraphs, separated by a blank line.'),
  closing: z.string().describe("Closing paragraph(s) after the details card. No sign-off or signature."),
});

const DETAILS_CARD = new Set(["interview-scheduled", "rescheduled", "next-round", "shortlisted", "selected", "hired", "on-hold", "reviewing"]);

export type AssistantTurn = { role: "user" | "assistant"; content: string };
export type AssistantDraft = { subject: string; message: string; closing: string };

/** One turn of the email chat. Returns the reply and the complete email. */
export async function emailAssistant(input: {
  status: string; name: string; position: string; kind?: "status" | "manual"; draft: AssistantDraft; history: AssistantTurn[]; prompt: string;
}): Promise<AssistantDraft & { reply: string }> {
  const label = isApplicationStatus(input.status) ? applicationStatusLabel[input.status] : "Application update";
  const applicant = clean(input.name, 100) || "the candidate";
  const role = clean(input.position, 160) || "the position";
  const manual = input.kind === "manual";
  const system = [
    `You are the email writing assistant in the HR panel of ${COMPANY}. ${ABOUT_COMPANY}`,
    `HR is writing an email to a job applicant. Applicant: ${applicant}. Position: ${role}. Application status the email is about: "${label}".${manual ? " This is a manual email (no details card)." : ""}`,
    "Write or rewrite the email exactly as HR asks, and always return the complete email (subject, message, closing), even when only one part changes. Keep what HR did not ask to change.",
    "Rules for the email:",
    `- The message starts with "Dear ${applicant}," on its own line, then a blank line. Paragraphs are separated by a blank line. Plain text: no markdown, no bullet characters, no emojis, no placeholders like [Name].`,
    `- Subject in the form "<Topic>: ${role} | ${COMPANY}" unless HR asks otherwise.`,
    '- Do not add a sign-off, signature, "Regards", phone number or footer: the email layout adds the contact line, the HR signature and the footer automatically.',
    DETAILS_CARD.has(input.status) && !manual
      ? '- A details card (application / interview / joining details) is shown between the message and the closing, so do not repeat those details; the message may end with a line such as "Below are the details:".'
      : "- There is no details card in this email.",
    "- Professional, warm and clear Indian-English; match the tone HR asks for. Write in another language only if HR asks.",
    '- If HR asks a question instead of a change, answer it in "reply" and return the current email unchanged.',
  ].join("\n");
  const turns = input.history
    .slice(-20)
    .map((h) => ({ role: h.role === "assistant" ? ("assistant" as const) : ("user" as const), content: String(h.content ?? "").slice(0, 8000) }))
    .filter((h) => h.content.trim());
  // The conversation must start with HR (user) and alternate.
  while (turns.length && turns[0].role !== "user") turns.shift();
  const d = input.draft;
  const current = `Current email in the form:\nSubject: ${d.subject || "(empty)"}\n\nMessage:\n${d.message || "(empty)"}\n\nClosing:\n${d.closing || "(empty)"}\n\nHR's request: ${String(input.prompt).slice(0, 2000)}`;
  const out = await ask({ system, messages: [...turns, { role: "user", content: current }], schema: EmailSchema, effort: "low", maxTokens: 8000 });
  return {
    reply: clean(out.reply, 600) || "Here is the email.",
    subject: clean(out.subject, 200),
    message: String(out.message ?? "").trim().slice(0, 5000),
    closing: String(out.closing ?? "").trim().slice(0, 5000),
  };
}
