"use client";

import Link from "@/components/site/intent-link";
import { useActionState, useEffect, useRef, useState } from "react";
import { Loader2, Save, Sparkles } from "lucide-react";
import { FormField, FormSection, FormSelect, FormTextarea } from "@/components/admin/form";
import type { CareerValues } from "@/lib/careers-validation";
import { HIRING_STEPS_MAX, JOB_MODES, JOB_TYPES, LOCATION_SUGGESTIONS, toJobType } from "@/lib/careers-shared";
import { inr, rangeFromText } from "@/lib/salary-fit";
import { createCareerAction, generateJobDetailsAction, jobAiReadyAction, updateCareerAction, type CareerFormState } from "./actions";
import { toast, useResultToast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { useUnsavedChanges } from "@/components/admin/leave-guard";
import { useFormDirty } from "@/components/admin/use-form-dirty";
import { LOCATION_MAX, PAGE_INTRO_MAX, SHORT_INTRO_MAX, SLUG_MAX } from "@/lib/careers-validation";

/** Fields "Fill details with AI" writes (role basics, salary and hiring process stay HR's). */
const AI_FIELDS = ["short", "intro", "department", "summary", "responsibilities", "requirements", "qualifications", "perks", "skills", "learn"] as const;

const rupeesText = (x: string) => x.replace(/[₹,\s]/g, "");

/** "= ₹4,80,000 (₹4.8 LPA, ≈ ₹40,000 a month). " under a salary box. */
function inrHint(x: string, period: string) {
  const n = Number(rupeesText(x));
  if (!rupeesText(x) || !Number.isFinite(n) || n < 1000) return "";
  const lpa = (v: number) => (v / 100000).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return period === "month"
    ? `= ${inr(n)} a month (≈ ${inr(n * 12)} a year, ₹${lpa(n * 12)} LPA). `
    : `= ${inr(n)} (₹${lpa(n)} LPA, ≈ ${inr(n / 12)} a month). `;
}

/** The form's control by name (most inputs are uncontrolled). */
const control = (form: HTMLFormElement | null, name: string) =>
  (form?.elements.namedItem(name) ?? null) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;

/** Puts a value into an uncontrolled box and lets its counter know. */
function setControl(form: HTMLFormElement | null, name: string, value: string) {
  const el = control(form, name);
  if (!el) return;
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const boxClass =
  "h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

export function CareerForm({
  mode,
  initial,
}: {
  mode: "create" | "edit";
  initial: CareerValues;
}) {
  const [state, action, saving] = useActionState<CareerFormState, FormData>(
    mode === "create" ? createCareerAction : updateCareerAction.bind(null, initial.slug),
    {}
  );
  const values = state.values ?? initial;
  const errors = state.status === "error" ? (state.errors ?? {}) : {};
  useResultToast(state);
  const formRef = useRef<HTMLFormElement>(null);
  // Unsaved changes (as GrowthValley's job editor): leaving asks first, and a badge shows by Save.
  const dirty = useFormDirty(formRef, state.nonce ?? "initial", state.status === "saved");
  useUnsavedChanges(dirty && !saving);

  // "Fill details with AI" (as GrowthValley's job editor): needs the Claude key.
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [writing, setWriting] = useState(false);
  const [aiError, setAiError] = useState("");
  useEffect(() => {
    jobAiReadyAction().then(setAiReady, () => setAiReady(false));
  }, []);
  const fillWithAi = async () => {
    const form = formRef.current;
    const get = (k: string) => control(form, k)?.value ?? "";
    if (!get("role").trim()) {
      setAiError("Enter the role name first, e.g. React Developer.");
      control(form, "role")?.focus();
      return;
    }
    setAiError("");
    let targets: string[] = AI_FIELDS.filter((k) => !get(k).trim());
    if (!targets.length) {
      if (!(await confirmDialog("Every description field already has text. Write all of them again with AI? Your current text will be replaced.", { title: "Replace the description?", confirmLabel: "Replace" }))) return;
      targets = [...AI_FIELDS];
    }
    setWriting(true);
    try {
      const r = await generateJobDetailsAction({
        role: get("role"), location: get("location"), mode: get("mode"), type: get("type"),
        experienceMin: get("experienceMin"), experienceMax: get("experienceMax"), department: get("department"), salary: get("salary"),
      });
      if (!r.ok) {
        if (r.field === "role") setAiError(r.message);
        toast.error(r.message);
        return;
      }
      let n = 0;
      for (const k of targets) {
        const v = r.fields[k as keyof typeof r.fields];
        if (v) {
          setControl(form, k, v);
          n += 1;
        }
      }
      toast.success(`${n} field(s) written by AI. Review them before saving.`);
    } catch {
      toast.error("The AI assistant could not answer. Please try again.");
    } finally {
      setWriting(false);
    }
  };

  // Salary range for the Apply form (₹ per month or per year). The boxes are
  // filled in from the "Salary" text when they are still empty.
  const [salaryPeriod, setSalaryPeriod] = useState(values.salaryPeriod === "year" ? "year" : "month");
  const [salaryMin, setSalaryMin] = useState(values.salaryMin);
  const [salaryMax, setSalaryMax] = useState(values.salaryMax);
  const [salaryFilled, setSalaryFilled] = useState("");
  const fillRangeFromText = (e: React.FocusEvent<HTMLDivElement>) => {
    const box = e.target as HTMLInputElement;
    if (box.name !== "salary" || rupeesText(salaryMax)) return;
    const r = rangeFromText(box.value);
    if (!r) return;
    setSalaryMin(r.min ? String(r.min) : "");
    setSalaryMax(String(r.max));
    setSalaryPeriod(r.period);
    setSalaryFilled(`Range filled in from the salary text: ${r.min ? `${inr(r.min)} – ` : "up to "}${inr(r.max)} per ${r.period}. Check it below: the application form uses it.`);
  };
  const per = salaryPeriod === "year" ? "year" : "month";

  return (
    // key remounts the inputs so defaultValues refresh after each result
    <form ref={formRef} action={action} key={state.nonce ?? "initial"} className="space-y-6" noValidate>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-uk-blue/30 bg-uk-surface-blue p-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-uk-blue text-uk-white">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-uk-heading">Write the job details with AI</h2>
            <p className="mt-0.5 text-xs text-uk-muted">
              {aiReady === false
                ? "The AI assistant is not set up yet. Add the Anthropic API key in Site settings → API keys."
                : "Type the role name (and location, type, experience if you like), then fill the intro, about the role, responsibilities, skills, qualifications and perks in one click. Fields left empty are also written automatically when you create the role."}
            </p>
            {aiError && <p role="alert" className="mt-1 text-xs text-destructive">{aiError}</p>}
          </div>
        </div>
        <button
          type="button"
          onClick={fillWithAi}
          disabled={writing || saving || !aiReady}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
        >
          {writing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {writing ? "Writing…" : "Fill details with AI"}
        </button>
      </section>

      <FormSection title="Role" description="Shown in the open-roles list on /careers and the Team page.">
        <FormField label="Role" name="role" full maxLength={150} defaultValue={values.role} error={errors.role} hint="Optional. e.g. Senior React / Next.js Engineer. Left blank it is saved as “Untitled role”." />
        <FormField
          label="Slug"
          name="slug"
          slugFrom="role"
          maxLength={SLUG_MAX}
          readOnly={mode === "edit"}
          defaultValue={values.slug}
          error={errors.slug}
          hint={mode === "edit" ? "The slug can't be changed after creation." : "Optional, leave blank and it is made from the role name. It becomes the job's web address."}
        />
        <FormField label="Location" name="location" maxLength={LOCATION_MAX} defaultValue={values.location} error={errors.location} suggestions={LOCATION_SUGGESTIONS} hint="Optional (blank = India). Pick a suggestion or type your own, e.g. Nashik, Maharashtra. Candidates search and filter by this." />
        <FormSelect
          label="Job mode"
          name="mode"
          defaultValue={values.mode}
          error={errors.mode}
          options={JOB_MODES.map((m) => ({ value: m, label: m }))}
          hint="Shown as a badge on the listing and the job page."
        />
        <FormSelect
          label="Job type"
          name="type"
          // a role saved when this was free text starts on its closest type
          defaultValue={toJobType(values.type)}
          error={errors.type}
          options={JOB_TYPES.map((t) => ({ value: t, label: t }))}
          hint="Shown on the listing and the job page. Candidates can filter open roles by it."
        />
        <FormField
          label="Published date"
          name="postedAt"
          type="date"
          defaultValue={values.postedAt}
          error={errors.postedAt}
          hint="Shown as “Posted …” on the listing. Roles from the last 7 days get a New badge. Blank = today."
        />
        <FormField
          label="Minimum experience (years)"
          name="experienceMin"
          type="number"
          inputMode="numeric"
          defaultValue={values.experienceMin}
          error={errors.experienceMin}
          hint="Whole years. 0 or blank for freshers."
        />
        <FormField
          label="Maximum experience (years)"
          name="experienceMax"
          type="number"
          inputMode="numeric"
          defaultValue={values.experienceMax}
          error={errors.experienceMax}
          hint="Leave blank for “minimum+ years”."
        />
        <FormTextarea label="About the role" name="summary" full rows={6} defaultValue={values.summary} error={errors.summary} hint="Optional. One per line, up to 50, no character limit. Each line shows as its own paragraph in “About the role” on the job page." />
        <FormField label="Short intro" name="short" full defaultValue={values.short} error={errors.short} maxLength={SHORT_INTRO_MAX} hint="Optional. The line under the role title in the open-roles list." />
        <FormTextarea label="Job page intro" name="intro" full rows={3} defaultValue={values.intro} error={errors.intro} maxLength={PAGE_INTRO_MAX} hint="Optional. Shown under the role title at the top of the job page. Blank = the short intro." />
        <FormField label="Department" name="department" defaultValue={values.department} error={errors.department} maxLength={80} hint="Optional. Shown on the job page, e.g. Engineering." />
        <div onBlur={fillRangeFromText}>
          <FormField
            label="Salary"
            name="salary"
            defaultValue={values.salary}
            error={errors.salary}
            maxLength={80}
            hint={salaryFilled || "Optional. Shown on the job page, e.g. ₹15,000 – ₹30,000 per month or ₹3–5 LPA. The range boxes below are filled in from it when empty."}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="f-salaryPeriod" className="text-sm font-medium text-uk-heading">Salary range is</label>
          <select id="f-salaryPeriod" name="salaryPeriod" value={salaryPeriod} onChange={(e) => setSalaryPeriod(e.target.value === "year" ? "year" : "month")} className={boxClass}>
            <option value="month">Per month</option>
            <option value="year">Per year</option>
          </select>
          <p className="text-xs text-uk-muted">The amounts below are per month or per year. Candidates enter their expected salary the same way, and the note on the application form uses it.</p>
        </div>
        <div className="space-y-2">
          <label htmlFor="f-salaryMin" className="text-sm font-medium text-uk-heading">Salary range: minimum (₹ per {per})</label>
          <input
            id="f-salaryMin" name="salaryMin" inputMode="numeric" maxLength={14} value={salaryMin} onChange={(e) => setSalaryMin(e.target.value)}
            placeholder={per === "year" ? "e.g. 300000" : "e.g. 25000"} aria-invalid={errors.salaryMin ? true : undefined} className={boxClass}
          />
          {errors.salaryMin && <p role="alert" className="text-xs text-destructive">{errors.salaryMin}</p>}
          <p className="text-xs text-uk-muted">Optional. {inrHint(salaryMin, per)}With the maximum, it sets how hard the AI interview questions are.</p>
        </div>
        <div className="space-y-2 sm:col-span-2">
          <label htmlFor="f-salaryMax" className="text-sm font-medium text-uk-heading">Salary range: maximum (₹ per {per})</label>
          <input
            id="f-salaryMax" name="salaryMax" inputMode="numeric" maxLength={14} value={salaryMax} onChange={(e) => setSalaryMax(e.target.value)}
            placeholder={per === "year" ? "e.g. 600000" : "e.g. 30000"} aria-invalid={errors.salaryMax ? true : undefined} className={`${boxClass} sm:max-w-sm`}
          />
          {errors.salaryMax && <p role="alert" className="text-xs text-destructive">{errors.salaryMax}</p>}
          <p className="text-xs text-uk-muted">
            Optional. {inrHint(salaryMax, per)}The most this role offers. A candidate expecting more sees a note with this maximum and can continue only after ticking “I&apos;m comfortable with up to this salary”.
          </p>
        </div>
      </FormSection>

      <FormSection title="Details">
        <FormTextarea label="Responsibilities" name="responsibilities" full rows={6} defaultValue={values.responsibilities} error={errors.responsibilities} hint="Optional. One per line, up to 50, no character limit. Leave empty to hide this section on the job page." />
        <FormTextarea label="Required skills" name="requirements" full rows={6} defaultValue={values.requirements} error={errors.requirements} hint="Optional. One per line, up to 50, no character limit. Leave empty to hide this section on the job page." />
        <FormTextarea
          label="Qualifications"
          name="qualifications"
          full
          rows={4}
          defaultValue={values.qualifications}
          error={errors.qualifications}
          hint="Optional. One per line, up to 50, no character limit, e.g. B.E. / B.Tech in Computer Science or equivalent. Leave empty to hide this section on the job page."
        />
        <FormTextarea label="Perks" name="perks" full rows={5} defaultValue={values.perks} error={errors.perks} hint="Optional. One per line, up to 50, no character limit. Leave empty to hide this section on the job page." />
        <FormTextarea label="Skill tags" name="skills" full rows={4} defaultValue={values.skills} error={errors.skills} hint="Optional. Short skills shown as tags on the job page, e.g. React. One per line, up to 30, 80 characters each." />
        <FormTextarea label="What you'll learn" name="learn" full rows={4} defaultValue={values.learn} error={errors.learn} hint="Optional. One per line, up to 50, 300 characters each. Leave empty to hide this section on the job page." />
      </FormSection>

      <FormSection
        title="Hiring process"
        description="The recruitment stages candidates see on this job's page, in order. Tailor them to the role, e.g. a portfolio review for designers."
      >
        <FormTextarea
          label="Stages"
          name="hiringProcess"
          full
          rows={7}
          defaultValue={values.hiringProcess}
          error={errors.hiringProcess}
          hint={`One stage per line, written as “Title | what happens”. Up to ${HIRING_STEPS_MAX} stages. Optional: left empty, the standard hiring process is shown.`}
        />
      </FormSection>

      <FormSection title="Visibility">
        {/* GrowthValley's job statuses: Published (open), Draft, or Closed (hidden, no new applications). */}
        <FormSelect
          label="Status"
          name="jobStatus"
          defaultValue={values.published === "on" ? "open" : values.closed === "on" ? "closed" : "draft"}
          options={[
            { value: "open", label: "Published" },
            { value: "draft", label: "Draft" },
            { value: "closed", label: "Closed" },
          ]}
          hint={`Draft hides it from the live site. Closed hides it and takes no new applications.${mode === "edit" && initial.closed === "on" ? " This role is closed: it is hidden and takes no new applications until you publish it." : ""}`}
          full
        />
      </FormSection>

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-uk-line bg-uk-card/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6">
        <Link
          href="/admin/careers"
          className="inline-flex h-10 items-center rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
        >
          Back to careers
        </Link>
        {mode === "edit" && dirty && !saving && (
          <span className="ml-auto rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">Unsaved changes</span>
        )}
        <button
          type="submit"
          disabled={saving}
          className="btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? "Saving…" : mode === "create" ? "Create role" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
