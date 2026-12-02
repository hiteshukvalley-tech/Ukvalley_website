"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { AlertCircle, ArrowRight, Check, ChevronDown, FileText, Loader2, Share2, Upload, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  COVER_LETTER_MAX, CURRENT_COMPANY_MAX, EDUCATION_MAX, EMAIL_MAX, EXPERIENCE_OPTIONS, SKILLS_MAX, LOCATION_MAX, NAME_MAX, PORTFOLIO_MAX,
  LONG_TEXT_MAX, NOTICE_OPTIONS, RESUME_MAX_BYTES, SALARY_TEXT_MAX, SOURCE_OPTIONS, SOURCE_OTHER_MAX, isFresher, latestJoiningDate, readApplication,
  RESUME_ACCEPT, resumeError, validateApplication, type ApplyResult,
} from "@/lib/applications-validation";
import { inr, inrPer, rangeOf, rangeText, rupeesOf, salaryHint, type SalaryJob } from "@/lib/salary-fit";
import { validatePhone } from "@/lib/contact-validation";
import { DEFAULT_HIRING_PROCESS, todayInIndia, type HiringStep, OPEN_APPLICATION } from "@/lib/careers-shared";
import { T, Tx, useT } from "@/components/site/texts-context";
import { trackEvent } from "@/lib/analytics";

/**
 * Careers "Apply" popup. Wrap the open roles in <CareerApplyProvider>; any
 * <ApplyButton position="…"> inside opens the application form with that
 * position filled in. Submissions go to POST /careers/apply.
 */

type ApplyContextValue = {
  open: (position?: string, trigger?: HTMLElement | null) => void;
  /** False when no role is open: role buttons then email HR (open applications still open the form). */
  accepting: boolean;
  hrEmail?: string;
};
const ApplyContext = createContext<ApplyContextValue>({ open: () => {}, accepting: false });

export function ApplyButton({
  position,
  className,
  children,
}: {
  position?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { open, accepting, hrEmail } = useContext(ApplyContext);
  // No open roles: a role's button becomes an email to HR (or disappears when no
  // address is known). An open application (no position) is always taken, as GrowthValley.
  if (!accepting && position !== undefined) {
    return hrEmail ? <a href={`mailto:${hrEmail}`} className={className}>{children}</a> : null;
  }
  return (
    <button type="button" onClick={(e) => open(position, e.currentTarget)} className={`cursor-pointer ${className ?? ""}`}>
      {children}
    </button>
  );
}

export function CareerApplyProvider({
  positions,
  processes = {},
  salaries = {},
  autoOpen,
  hrEmail,
  children,
}: {
  positions: string[];
  /** Hiring stages per role title, shown as "What happens next" after applying. */
  processes?: Record<string, HiringStep[]>;
  /** Salary range per role title, for the expected-salary note (roles without one are left out). */
  salaries?: Record<string, SalaryJob>;
  /** Role whose form opens straight away when the URL has ?apply (a shared job link). */
  autoOpen?: string;
  /** Where the apply buttons point when no role is open. */
  hrEmail?: string;
  children: React.ReactNode;
}) {
  const [position, setPosition] = useState<string | null>(null);
  const isOpen = position !== null;
  const opener = useRef<HTMLElement | null>(null);

  const t = useT();
  // A started application is not closed by accident (Esc, a tap outside, the close
  // button): as GrowthValley's form, closing asks first once anything was typed or attached.
  const dirty = useRef(false);
  const setDirty = useCallback((v: boolean) => {
    dirty.current = v;
  }, []);
  const open = useCallback((p?: string, trigger?: HTMLElement | null) => {
    opener.current = trigger ?? (document.activeElement as HTMLElement | null);
    dirty.current = false;
    setPosition(p ?? "");
  }, []);
  const close = useCallback(() => {
    dirty.current = false;
    setPosition(null);
  }, []);
  const requestClose = useCallback(() => {
    if (dirty.current && !window.confirm(t("Close the application? What you entered will be lost."))) return;
    close();
  }, [close, t]);
  const accepting = positions.length > 0;

  // A shared job link (/careers/<slug>?apply=1) opens the form for that role.
  // The page only renders for an open role (a closed one redirects to Careers),
  // and the flag is dropped from the address so a reload or Back doesn't reopen it.
  useEffect(() => {
    if (!autoOpen || !positions.includes(autoOpen)) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("apply")) return;
    url.searchParams.delete("apply");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    // A beat after hydration, so the page loader has faded first.
    const t = window.setTimeout(() => setPosition(autoOpen), 300);
    return () => window.clearTimeout(t);
  }, [autoOpen, positions]);

  // The modal Dialog below handles Escape, backdrop clicks, the focus trap
  // and the page scroll lock, and hands focus back to the opener on close.

  // Scroll line + "Scroll for more" pill, as in the scoping-call popup.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showHint, setShowHint] = useState(false);
  const [progress, setProgress] = useState(0);
  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? el.scrollTop / max : 0);
    setShowHint(max > 8 && el.scrollTop + el.clientHeight < el.scrollHeight - 24);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let ro: ResizeObserver | undefined;
    // The portalled panel mounts a beat after this effect runs.
    const start = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      el.scrollTop = 0;
      measure();
      // The form grows and shrinks (field errors, the "sent" screen): re-measure.
      ro = new ResizeObserver(measure);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }, 60);
    return () => {
      window.clearTimeout(start);
      ro?.disconnect();
    };
  }, [isOpen, measure]);

  return (
    <ApplyContext.Provider value={{ open, accepting, hrEmail }}>
      {children}
      <Dialog.Root open={isOpen} onOpenChange={(o) => !o && requestClose()}>
        <Dialog.Portal>
        <Dialog.Backdrop className="scoping-fade fixed inset-0 z-[90] bg-uk-heading/50 backdrop-blur-md dark:bg-[#070511]/70" />
        <Dialog.Viewport className="fixed inset-0 z-[90] flex items-center justify-center p-4 sm:p-6">
          <Dialog.Popup
            aria-labelledby="apply-title"
            // Start on the first field; return to the button that opened it.
            initialFocus={() => document.getElementById("apply-name") ?? true}
            finalFocus={() => (opener.current?.isConnected ? opener.current : true)}
            className="scoping-pop relative w-full max-w-2xl outline-none"
            data-lenis-prevent
          >
            <div
              className="pointer-events-none absolute -inset-2 rounded-[2rem] bg-gradient-to-br from-uk-yellow/40 via-uk-blue/30 to-uk-blue-bright/40 opacity-90 blur-lg dark:opacity-100"
              aria-hidden
            />
            <div className="scoping-ring pointer-events-none absolute -inset-[2px] rounded-[1.75rem]" aria-hidden />

            {/* Scroll line — OUTSIDE the popup box, riding its right edge
                against the dimmed page, so it never hides or scrolls away */}
            <div
              className="pointer-events-none absolute -right-3 inset-y-8 z-20 w-1.5 rounded-full bg-white/25 shadow-inner backdrop-blur-sm dark:bg-white/10"
              aria-hidden
            >
              <div
                className="w-full rounded-full bg-gradient-to-b from-uk-yellow via-uk-blue to-uk-blue-bright shadow-[0_0_10px_rgba(49,0,255,0.8)]"
                style={{ height: `${Math.max(progress * 100, 4)}%` }}
              />
            </div>

            <div className="relative">
              <Dialog.Close
                className="absolute right-4 top-4 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-uk-line bg-white/90 text-uk-muted shadow-float backdrop-blur transition-all duration-300 hover:rotate-90 hover:border-uk-blue/50 hover:text-uk-blue dark:bg-uk-card/90"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
              {/* The panel scrolls with its native bar hidden (scoping-scroll);
                  the line above shows where you are */}
              <div
                ref={scrollRef}
                onScroll={measure}
                className="scoping-scroll max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-3xl border border-uk-line bg-uk-surface shadow-premium-lg sm:max-h-[calc(100dvh-3rem)]"
              >
                <div>
                <div className="relative h-1.5 w-full overflow-hidden" aria-hidden>
                  <div className="absolute inset-0 bg-gradient-to-r from-uk-yellow via-uk-blue to-uk-blue-bright" />
                  <div className="scoping-sheen absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent" />
                </div>

                <div className="relative overflow-hidden bg-uk-surface-blue px-5 pb-6 pt-6 sm:px-8 sm:pt-8">
                  <div className="absolute inset-0 bg-blueprint bg-grid-fade opacity-60" aria-hidden />
                  <div className="relative flex flex-col gap-2 pr-12">
                    <span className="inline-flex w-fit items-center gap-2 rounded-full border border-uk-blue/25 bg-white/70 px-3.5 py-1.5 text-[0.65rem] font-bold uppercase tracking-[0.2em] text-uk-blue dark:bg-uk-card/70">
                      <T>Careers at Ukvalley</T>
                    </span>
                    <h2 id="apply-title" className="font-heading text-2xl font-bold leading-tight text-uk-heading">
                      <T>Apply to join Ukvalley</T>
                    </h2>
                    <p className="text-sm text-uk-muted">
                      <T>Fields marked</T> <span className="text-red-600 dark:text-red-400">*</span> <T>are required. Our HR team reads every application and replies by email.</T>
                    </p>
                  </div>
                </div>

                <div className="p-5 sm:p-8">
                  <ApplicationForm initialPosition={position ?? ""} positions={positions} processes={processes} salaries={salaries} onDone={close} onDirty={setDirty} />
                </div>
                </div>
              </div>

              {/* "Scroll for more" pill — sits over the panel's bottom edge
                  until the user reaches the end of the form */}
              {showHint && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center" aria-hidden>
                  <span className="glass mb-3 inline-flex animate-bounce items-center gap-1.5 rounded-full border border-uk-blue/30 bg-white/85 px-4 py-1.5 text-[0.65rem] font-bold uppercase tracking-[0.18em] text-uk-blue shadow-float backdrop-blur dark:border-uk-blue/40 dark:bg-uk-card/85">
                    <T>Scroll for more</T>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </span>
                </div>
              )}
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </ApplyContext.Provider>
  );
}

function ApplicationForm({
  initialPosition,
  positions,
  processes,
  salaries,
  onDone,
  onDirty,
}: {
  initialPosition: string;
  positions: string[];
  processes: Record<string, HiringStep[]>;
  salaries: Record<string, SalaryJob>;
  onDone: () => void;
  /** Anything typed, picked or attached (the popup then asks before closing). */
  onDirty?: (dirty: boolean) => void;
}) {
  const t = useT();
  const [status, setStatus] = useState<"idle" | "submitting" | "sent">("idle");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [fileName, setFileName] = useState<string>();
  // The visitor's time zone, written into the hidden field after mounting (the
  // server can't know it); left empty, interview times are in India time.
  const timeZoneField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      if (timeZoneField.current) timeZoneField.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    } catch {}
  }, []);
  const [coverLength, setCoverLength] = useState(0);
  // "How did you hear about us?": "Other" opens a box for their own words.
  const [source, setSource] = useState("");
  const [sentTo, setSentTo] = useState<{ name: string; email: string; position: string }>();
  const firstField = useRef<HTMLInputElement>(null);
  // Bounds of the joining-date picker: today (India) to 12 months ahead.
  const [today] = useState(todayInIndia);
  // "Experience & expectations" (as GrowthValley's form): the role picked decides
  // the salary unit and the note; freshers skip company, salary and notice period.
  const [pickedPosition, setPickedPosition] = useState(positions.includes(initialPosition) || initialPosition === OPEN_APPLICATION ? initialPosition : "");
  const [pickedExperience, setPickedExperience] = useState("");
  const [expectedSalary, setExpectedSalary] = useState("");
  const [acceptCap, setAcceptCap] = useState(false);
  const [summaryLength, setSummaryLength] = useState(0);
  const [expectLength, setExpectLength] = useState(0);
  const roleSalary = salaries[pickedPosition];
  const range = rangeOf(roleSalary);
  const period = range?.period ?? "year";
  const expected = rupeesOf(expectedSalary);
  const above = !!(range && expected && expected > range.max);
  const fresher = isFresher(pickedExperience);

  useEffect(() => {
    firstField.current?.focus();
  }, []);

  function clearError(name: string) {
    setErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const input = readApplication(data);
    const errs = validateApplication(input, { salary: salaries[input.position] ?? null });
    const file = data.get("resume");
    const fileErr = resumeError(typeof file === "string" ? null : file);
    if (fileErr) errs.resume = fileErr;
    setErrors(errs);
    setFormError(undefined);
    if (Object.keys(errs).length) {
      // Take the user to the first problem.
      const first = Object.keys(errs)[0];
      (form.elements.namedItem(first === "resume" ? "resume-button" : first) as HTMLElement | null)?.focus();
      return;
    }

    setStatus("submitting");
    let result: ApplyResult | undefined;
    try {
      const res = await fetch("/careers/apply", { method: "POST", body: data });
      result = (await res.json()) as ApplyResult;
    } catch {
      result = undefined;
    }

    if (result?.ok) {
      // Analytics: the role applied for, never the applicant's details.
      trackEvent("form_submit", { form_name: "career_application", form_type: "job_application", job_position: input.position });
      setSentTo({ name: input.name.split(" ")[0], email: input.email, position: input.position });
      onDirty?.(false);
      setStatus("sent");
      return;
    }
    if (result && result.kind === "closed") {
      // The role was closed after this page was opened: say so, then show the current openings.
      setFormError(result.message);
      const target = result.redirectTo;
      window.setTimeout(() => window.location.assign(target), 2500);
      return;
    }
    setStatus("idle");
    if (result && result.kind === "invalid") {
      setErrors(result.errors);
      if (result.errors.form) setFormError(result.errors.form);
      return;
    }
    setFormError(
      result && "message" in result
        ? result.message
        : "Something went wrong while sending your application. Please check your connection and try again."
    );
  }

  if (status === "sent" && sentTo) {
    // Match the typed position to a listed role, ignoring case; open applications get the default flow.
    const key = Object.keys(processes).find((p) => p.toLowerCase() === sentTo.position.trim().toLowerCase());
    const steps = (key && processes[key]) || DEFAULT_HIRING_PROCESS;
    return (
      <div className="flex flex-col items-center py-6 text-center" role="status">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-uk-blue/15 text-uk-blue">
          <Check className="h-7 w-7" />
        </span>
        <h3 className="mt-4 font-heading text-xl font-bold text-uk-heading"><T>Thank you,</T> {sentTo.name}<T>! Your application is in.</T></h3>
        <p className="mt-2 max-w-md text-sm text-uk-body">
          <T>We&apos;ve received your application for</T> <span className="font-semibold text-uk-heading"><Tx>{sentTo.position}</Tx></span> <T>and
          sent a confirmation to</T> <span className="font-semibold text-uk-heading"><Tx>{sentTo.email}</Tx></span><T>. Our HR team will be in
          touch if your profile is a match.</T>
        </p>
        <div className="mt-6 w-full max-w-md rounded-2xl border border-uk-line bg-uk-card p-5 text-left">
          <h4 className="font-heading text-sm font-bold uppercase tracking-[0.14em] text-uk-muted"><T>What happens next</T></h4>
          <ol className="mt-3 flex flex-col gap-3">
            {steps.map((s, i) => (
              <li key={`${i}-${s.title}`} className="flex items-start gap-3">
                <span
                  className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-bold ${
                    i === 0 ? "bg-uk-blue text-uk-white" : "bg-uk-blue/12 text-uk-blue"
                  }`}
                  data-scan-skip=""
                >
                  {i + 1}
                </span>
                <span className="min-w-0 text-sm text-uk-body wrap-anywhere">
                  <span className="font-semibold text-uk-heading"><Tx>{s.title}</Tx></span>
                  {i === 0 && <span className="ml-2 rounded-full bg-uk-blue/10 px-2 py-0.5 text-[0.65rem] font-semibold text-uk-blue"><T>You are here</T></span>}
                </span>
              </li>
            ))}
          </ol>
        </div>
        <button
          type="button"
          onClick={onDone}
          className="mt-6 inline-flex h-11 items-center rounded-full bg-uk-blue px-6 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright"
        >
          <T>Close</T>
        </button>
      </div>
    );
  }

  const submitting = status === "submitting";
  return (
    <form onSubmit={onSubmit} onInput={() => onDirty?.(true)} onChange={() => onDirty?.(true)} noValidate className="flex flex-col gap-5">
      {/* Honeypot — hidden from people; bots fill it and are ignored. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          <T>Website</T>
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field label="Full Name" htmlFor="apply-name" error={errors.name} required>
          <Input
            ref={firstField} id="apply-name" name="name" autoComplete="name" placeholder={t("Your full name")} maxLength={NAME_MAX}
            aria-invalid={!!errors.name || undefined} onInput={() => clearError("name")} className="h-11 px-3.5"
          />
        </Field>
        <Field label="Email Address" htmlFor="apply-email" error={errors.email} required>
          <Input
            id="apply-email" name="email" type="email" autoComplete="email" placeholder={t("you@example.com")} maxLength={EMAIL_MAX}
            aria-invalid={!!errors.email || undefined} onInput={() => clearError("email")} className="h-11 px-3.5"
          />
        </Field>
        <Field label="Phone Number" htmlFor="apply-phone" error={errors.phone} required>
          <Input
            id="apply-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder={t("+91 98765 43210")} maxLength={18}
            aria-invalid={!!errors.phone || undefined}
            onInput={() => clearError("phone")}
            onBlur={(e) => {
              const err = e.target.value.trim() ? validatePhone(e.target.value) : undefined;
              if (err) setErrors((prev) => ({ ...prev, phone: err }));
            }}
            className="h-11 px-3.5"
          />
        </Field>
        <Field label="Current Location" htmlFor="apply-location" error={errors.location} required>
          <Input
            id="apply-location" name="location" autoComplete="address-level2" placeholder={t("City, State")} maxLength={LOCATION_MAX}
            aria-invalid={!!errors.location || undefined} onInput={() => clearError("location")} className="h-11 px-3.5"
          />
        </Field>
        <Field label="Position Applied For" htmlFor="apply-position" error={errors.position} required>
          {/* Only open roles can be chosen; the server checks again on submit. */}
          <select
            id="apply-position" name="position" defaultValue={pickedPosition}
            aria-invalid={!!errors.position || undefined}
            onChange={(e) => {
              setPickedPosition(e.target.value);
              clearError("position");
              clearError("expectedSalary");
            }}
            // text-base on phones: iOS zooms into fields under 16px.
            className="h-11 w-full rounded-lg border border-uk-line bg-uk-card px-3 text-base text-uk-body outline-none transition-colors focus:border-uk-blue focus-visible:ring-3 focus-visible:ring-uk-blue/25 aria-invalid:border-destructive sm:text-sm"
          >
            <option value="" disabled><T>Select a position…</T></option>
            {positions.map((p) => (
              <option key={p} value={p}><Tx>{p}</Tx></option>
            ))}
            {/* No matching role: an open application (no role, no salary range), as GrowthValley. */}
            <option value={OPEN_APPLICATION}><T>Open application (any role)</T></option>
          </select>
        </Field>
        <Field label="Years Of Experience" htmlFor="apply-experience" error={errors.experience} required>
          <select
            id="apply-experience" name="experience" defaultValue=""
            aria-invalid={!!errors.experience || undefined}
            onChange={(e) => {
              setPickedExperience(e.target.value);
              clearError("experience");
              clearError("noticePeriod");
            }}
            // text-base on phones: iOS zooms into fields under 16px.
            className="h-11 w-full rounded-lg border border-uk-line bg-uk-card px-3 text-base text-uk-body outline-none transition-colors focus:border-uk-blue focus-visible:ring-3 focus-visible:ring-uk-blue/25 aria-invalid:border-destructive sm:text-sm"
          >
            <option value="" disabled><T>Select experience…</T></option>
            {EXPERIENCE_OPTIONS.map((x) => (
              <option key={x} value={x}><Tx>{x}</Tx></option>
            ))}
          </select>
        </Field>
        <Field label="Expected Joining Date (Optional)" htmlFor="apply-joining" error={errors.joiningDate}>
          <Input
            id="apply-joining" name="joiningDate" type="date" min={today} max={latestJoiningDate(today)}
            aria-invalid={!!errors.joiningDate || undefined} onInput={() => clearError("joiningDate")}
            title={t("The earliest date you could start with us")}
            // text-base on phones: iOS zooms into fields under 16px.
            className="h-11 px-3.5 text-base sm:text-sm"
          />
        </Field>
        <Field label="Portfolio / LinkedIn (Optional)" htmlFor="apply-portfolio" error={errors.portfolio}>
          <Input
            id="apply-portfolio" name="portfolio" type="text" inputMode="url" autoCapitalize="none" spellCheck={false} placeholder={t("https://")} maxLength={PORTFOLIO_MAX}
            aria-invalid={!!errors.portfolio || undefined} onInput={() => clearError("portfolio")} className="h-11 px-3.5"
          />
        </Field>
        <Field label="How Did You Hear About Ukvalley?" htmlFor="apply-source" error={errors.source} required>
          <select
            id="apply-source" name="source" value={source}
            aria-invalid={!!errors.source || undefined}
            onChange={(e) => {
              setSource(e.target.value);
              clearError("source");
              clearError("sourceOther");
            }}
            // text-base on phones: iOS zooms into fields under 16px.
            className="h-11 w-full rounded-lg border border-uk-line bg-uk-card px-3 text-base text-uk-body outline-none transition-colors focus:border-uk-blue focus-visible:ring-3 focus-visible:ring-uk-blue/25 aria-invalid:border-destructive sm:text-sm"
          >
            <option value="" disabled><T>Select an option…</T></option>
            {SOURCE_OPTIONS.map((x) => (
              <option key={x} value={x}><Tx>{x}</Tx></option>
            ))}
          </select>
        </Field>
        {source === "Other" && (
          <Field label="Please Tell Us Where" htmlFor="apply-source-other" error={errors.sourceOther} required>
            <Input
              id="apply-source-other" name="sourceOther" placeholder={t("e.g. a WhatsApp group, a newspaper ad")} maxLength={SOURCE_OTHER_MAX}
              aria-invalid={!!errors.sourceOther || undefined} onInput={() => clearError("sourceOther")} className="h-11 px-3.5"
            />
          </Field>
        )}
      </div>

      <Field label="Upload Resume (PDF or DOCX)" htmlFor="apply-resume-button" error={errors.resume} required>
        <div
          className={`flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3.5 py-3 ${
            errors.resume ? "border-destructive" : "border-uk-line-2 bg-uk-surface-2"
          }`}
        >
          {/* The button below is the one control people reach (Tab, screen
              readers); the real file input stays out of the tab order. */}
          <input
            id="apply-resume" name="resume" type="file" accept={RESUME_ACCEPT} className="sr-only" tabIndex={-1} aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFileName(f?.name);
              const err = f ? resumeError(f) : undefined;
              setErrors((prev) => {
                const next = { ...prev };
                if (err) next.resume = err;
                else delete next.resume;
                return next;
              });
            }}
          />
          <button
            type="button" name="resume-button" id="apply-resume-button"
            onClick={() => document.getElementById("apply-resume")?.click()}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-uk-line bg-uk-card px-3.5 text-sm font-medium text-uk-heading transition-colors hover:border-uk-blue/50 hover:text-uk-blue"
          >
            <Upload className="h-4 w-4" />
            <T>Choose file</T>
          </button>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-uk-muted">
            {fileName ? (
              <>
                <FileText className="h-4 w-4 shrink-0 text-uk-blue" />
                <span className="truncate text-uk-body"><Tx>{fileName}</Tx></span>
              </>
            ) : (
              <T>No file chosen</T>
            )}
          </span>
          <span className="w-full text-xs text-uk-muted"><T>PDF (preferred) or Word .docx, up to</T> {RESUME_MAX_BYTES / 1024 / 1024} <T>MB. Old .doc files are not accepted.</T></span>
        </div>
      </Field>

      <Field label="Cover Letter (Optional)" htmlFor="apply-cover" error={errors.coverLetter}>
        <Textarea
          id="apply-cover" name="coverLetter" rows={5} maxLength={COVER_LETTER_MAX} placeholder={t("Write your cover letter...")}
          onChange={(e) => {
            setCoverLength(e.target.value.length);
            clearError("coverLetter");
          }}
          aria-describedby="apply-cover-count"
          data-lenis-prevent
          className="h-32 min-h-32 resize-none overflow-y-auto overscroll-contain px-3.5 py-3 field-sizing-fixed"
        />
        <span id="apply-cover-count" className="self-end text-xs tabular-nums text-uk-muted">
          {coverLength}/{COVER_LETTER_MAX}
        </span>
      </Field>

      {/* Experience & expectations (as GrowthValley's form): helps HR match the role and offer. */}
      <fieldset className="flex flex-col gap-4 rounded-2xl border border-uk-line bg-uk-card p-4 sm:p-5">
        <legend className="px-1 font-heading text-sm font-bold text-uk-heading"><T>Experience &amp; expectations</T></legend>
        <p className="-mt-1 text-xs text-uk-muted"><T>Helps us match you to the right role and offer.</T></p>
        <div className="grid gap-4 sm:grid-cols-2">
          {!fresher && (
            <>
              <Field label="Current / Last Company (Optional)" htmlFor="apply-company" error={errors.currentCompany}>
                <Input
                  id="apply-company" name="currentCompany" autoComplete="organization" placeholder={t("e.g. ABC Technologies Pvt Ltd")} maxLength={CURRENT_COMPANY_MAX}
                  aria-invalid={!!errors.currentCompany || undefined} onInput={() => clearError("currentCompany")} className="h-11 px-3.5"
                />
              </Field>
              <Field label="Current Salary per Year (Optional)" htmlFor="apply-current-salary" error={errors.currentSalary}>
                <Input
                  id="apply-current-salary" name="currentSalary" placeholder={t("e.g. ₹3,00,000")} maxLength={SALARY_TEXT_MAX}
                  aria-invalid={!!errors.currentSalary || undefined} onInput={() => clearError("currentSalary")} className="h-11 px-3.5"
                />
              </Field>
              <Field label="Notice Period" htmlFor="apply-notice" error={errors.noticePeriod} required>
                <select
                  id="apply-notice" name="noticePeriod" defaultValue=""
                  aria-invalid={!!errors.noticePeriod || undefined} onChange={() => clearError("noticePeriod")}
                  className="h-11 w-full rounded-lg border border-uk-line bg-uk-card px-3 text-base text-uk-body outline-none transition-colors focus:border-uk-blue focus-visible:ring-3 focus-visible:ring-uk-blue/25 aria-invalid:border-destructive sm:text-sm"
                >
                  <option value="" disabled><T>Select notice period…</T></option>
                  {NOTICE_OPTIONS.map((x) => (
                    <option key={x} value={x}><Tx>{x}</Tx></option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {range && (
            <p role="note" className="rounded-xl border border-uk-line bg-uk-surface-2 p-3 text-sm text-uk-body sm:col-span-2">
              <T>Salary for this role:</T> <Tx>{rangeText(range)}</Tx>. <T>Please enter your expected salary per</T> <Tx>{period}</Tx>.
            </p>
          )}
          <Field label={`Expected Salary per ${period === "month" ? "Month" : "Year"} (₹)`} htmlFor="apply-expected-salary" error={errors.expectedSalary} required>
            <Input
              // QA #57: a real number field (whole rupees), not free text; the server checks it again (rupeesOf).
              id="apply-expected-salary" name="expectedSalary" type="number" inputMode="numeric" min={0} max={9999999999} step={1} value={expectedSalary}
              placeholder={period === "month" ? t("e.g. 30000") : t("e.g. 400000")}
              aria-invalid={!!errors.expectedSalary || undefined}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => {
                setExpectedSalary(e.target.value.replace(/\D/g, "").slice(0, 10));
                clearError("expectedSalary");
              }}
              className="h-11 px-3.5"
            />
            {expected !== null && expected >= 1000 && (
              <span className="text-xs text-uk-muted">
                <Tx>{salaryHint(expected, period)}</Tx>
                {range && !above && <span className="block text-emerald-600 dark:text-emerald-400">✓ <T>Your expectation is within the salary range for this role.</T></span>}
              </span>
            )}
          </Field>
          {above && range && expected && (
            <div role="note" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-uk-body sm:col-span-2">
              <p className="font-semibold text-uk-heading"><T>The maximum salary offered for this role is</T> <Tx>{inrPer(range.max, period)}</Tx>.</p>
              <p className="mt-1">
                <T>You expect</T> <Tx>{inrPer(expected, period)}</Tx>, <T>which is</T> <Tx>{inr(expected - range.max)}</Tx> <T>more than this role offers. If you are comfortable with a salary of up to</T> <Tx>{inrPer(range.max, period)}</Tx>, <T>tick the box below to continue your application.</T>
              </p>
              <label htmlFor="apply-accept-cap" className="mt-2 flex cursor-pointer items-start gap-2">
                <input
                  id="apply-accept-cap" name="acceptSalaryCap" type="checkbox" checked={acceptCap}
                  onChange={(e) => {
                    setAcceptCap(e.target.checked);
                    clearError("expectedSalary");
                  }}
                  className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]"
                />
                <span><T>Yes, I&apos;m comfortable with a salary of up to</T> <Tx>{inrPer(range.max, period)}</Tx> <T>for this role.</T></span>
              </label>
              <p className="mt-2 text-xs text-uk-muted">
                <T>Your expected salary stays on your application, so our HR team sees both. Not comfortable with this amount? You can change your expected salary above, or look at our other open roles.</T>
              </p>
            </div>
          )}
        </div>
        <Field label="Your Experience (Optional)" htmlFor="apply-exp-summary" error={errors.experienceSummary}>
          <Textarea
            id="apply-exp-summary" name="experienceSummary" rows={2} maxLength={LONG_TEXT_MAX}
            placeholder={t("What you have done: roles, projects, results, tools or skills you use.")}
            onChange={(e) => {
              setSummaryLength(e.target.value.length);
              clearError("experienceSummary");
            }}
            data-lenis-prevent
            className="min-h-16 resize-y px-3.5 py-3"
          />
          <span className="self-end text-xs tabular-nums text-uk-muted">{summaryLength}/{LONG_TEXT_MAX}</span>
        </Field>
        <Field label="What You Expect from This Role (Optional)" htmlFor="apply-expectations" error={errors.expectations}>
          <Textarea
            id="apply-expectations" name="expectations" rows={2} maxLength={LONG_TEXT_MAX}
            placeholder={t("e.g. Learning, growth, type of work, work mode, location.")}
            onChange={(e) => {
              setExpectLength(e.target.value.length);
              clearError("expectations");
            }}
            data-lenis-prevent
            className="min-h-16 resize-y px-3.5 py-3"
          />
          <span className="self-end text-xs tabular-nums text-uk-muted">{expectLength}/{LONG_TEXT_MAX}</span>
        </Field>
      </fieldset>

      {/* Optional details for the first-round (AI) interview's questions. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Education (Optional)" htmlFor="apply-education" error={errors.education}>
          <Input
            id="apply-education" name="education" placeholder={t("e.g. B.E. Computer Engineering, 2024")} maxLength={EDUCATION_MAX}
            aria-invalid={!!errors.education || undefined} onInput={() => clearError("education")} className="h-11 px-3.5"
          />
        </Field>
      </div>
      <Field label="Key Skills (Optional)" htmlFor="apply-skills" error={errors.skills}>
        <Input
          id="apply-skills" name="skills" placeholder={t("e.g. React, Node.js, MongoDB")} maxLength={SKILLS_MAX}
          aria-invalid={!!errors.skills || undefined} onInput={() => clearError("skills")} className="h-11 px-3.5"
        />
      </Field>
      <label className="flex items-start gap-2.5 text-sm text-uk-body">
        <input type="checkbox" name="whatsappOptIn" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" />
        <span><T>Send me interview invitations and reminders on WhatsApp too (to the phone number above).</T></span>
      </label>
      {/* The applicant's time zone, so interview times are shown in their own time. */}
      <input ref={timeZoneField} type="hidden" name="timeZone" defaultValue="" />

      {formError && (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <Tx>{formError}</Tx>
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="btn-sheen inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-uk-blue px-6 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {submitting ? <T>Submitting…</T> : <T>Submit Application</T>}
        {!submitting && <ArrowRight className="h-4 w-4" />}
      </button>
    </form>
  );
}

function Field({
  label,
  htmlFor,
  error,
  required,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={htmlFor} className="gap-0.5 text-sm font-medium text-uk-body">
        <Tx>{label}</Tx>
        {required && (
          <span className="text-red-600 dark:text-red-400" aria-hidden>
            {" "}*
          </span>
        )}
      </Label>
      {children}
      {error && (
        <span role="alert" className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <Tx>{error}</Tx>
        </span>
      )}
    </div>
  );
}

/**
 * Shares a job's apply link (/careers/<slug>?apply=1): the phone's share sheet
 * where there is one, otherwise copies it. Opening the link shows the form for
 * that role while it is open, or the Careers page with a "closed" notice after.
 */
export function ShareJobButton({ url, title, className }: { url: string; title: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        if (typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches) {
          try {
            await navigator.share({ title, url });
            return;
          } catch {
            // Share sheet dismissed or unavailable: fall back to copying.
          }
        }
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          window.prompt("Copy this link", url);
        }
      }}
    >
      {copied ? <Check className="h-4 w-4 text-uk-blue" /> : <Share2 className="h-4 w-4" />}
      <span aria-live="polite">{copied ? <T>Link copied</T> : <T>Share this job</T>}</span>
    </button>
  );
}

/**
 * The Careers page notice for /careers?closed=<slug>: someone opened a link to
 * a role that has since closed. Read in the browser so the page stays static.
 */
export function ClosedRoleNotice() {
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("closed");
    if (value === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the address once, after hydration
    setSlug(value);
  }, []);
  if (slug === null) return null;
  // The slug is made from the role title in the admin, so it reads back as one.
  const name = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    ? slug.replace(/-\d+$/, "").split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
    : "";
  return (
    <div role="status" className="mt-8 flex items-start gap-3 rounded-2xl border border-uk-yellow/50 bg-uk-yellow/10 p-5 text-sm text-uk-body">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
      <p>
        {name ? (
          <>
            <T>The</T> <span className="font-semibold text-uk-heading"><Tx>{name}</Tx></span> <T>opening is closed now and no longer takes applications.</T>
          </>
        ) : (
          <T>This job opening is closed now and no longer takes applications.</T>
        )}{" "}
        <T>Have a look at our current openings below.</T>
      </p>
    </div>
  );
}
