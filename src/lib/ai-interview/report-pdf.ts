// The AI interview PDF report (GrowthValley's aiInterviewPdf.js): candidate,
// role, status, the AI score with each area, summary, strengths, concerns,
// skill gaps, training, the test, the transcript, the warnings and the HR
// decision. `shared`: the hiring manager's copy (shared link) without email,
// phone, experience text, HR decision, HR notes or test answers.
// Pure (no database), so the unit tests can build one.

import { PdfDoc } from "./pdf.ts";
import {
  cheatFlagLabel, companyZone, criteriaRowsOf, experienceTypeLabel, formatInZone, hrDecisionLabel, interviewStatusLabel,
  recommendationLabel, sectionNameOf,
} from "./types.ts";
import type { InterviewRecord } from "./store";

const C = { ink: "#0f1115", text: "#1f2937", muted: "#64748b", line: "#e2e8f0", good: "#047857", warn: "#b45309", bad: "#be123c", bar: "#e2e8f0" };
const tone = (score100: number) => (score100 >= 70 ? C.good : score100 >= 50 ? C.warn : C.bad);
const INPUT = { speech: "spoken", typed: "typed", speech_edited: "spoken, corrected by the candidate" } as const;

export type ReportInterview = Pick<
  InterviewRecord,
  "candidate" | "position" | "experienceType" | "mode" | "status" | "schedule" | "startedAt" | "completedAt" | "createdAt" | "questions" | "answers" | "mcq" | "flags" | "evaluation" | "hr" | "config" | "attempt" | "endedBy" | "needsReview"
>;

/** A time in the interview's company time zone (its settings; India time by default), with the zone named. */
const whenIn = (tz: string) => (d: Date | null | undefined) => (d ? formatInZone(new Date(d), tz) : "");

function drawInterview(doc: PdfDoc, i: ReportInterview, company: string, shared: boolean) {
  const when = whenIn(companyZone(i.config));
  const heading = (t: string) => {
    doc.room(40);
    doc.moveDown(8);
    doc.text(t, { size: 13, bold: true, color: C.ink, gap: 0.15 });
    doc.rule(C.line);
    doc.moveDown(6);
  };
  const row = (label: string, value: string | null | undefined) => {
    if (!value) return;
    doc.room(16);
    const y = doc.y;
    doc.line(label, { size: 9.5, bold: true, color: C.muted, width: 130 });
    doc.text(value, { size: 9.5, indent: 135, gap: 0.3 });
    doc.y = Math.max(doc.y, y + 14);
  };
  const bullets = (title: string, items: string[] | undefined, color = C.text) => {
    if (!items?.length) return;
    doc.room(30);
    doc.text(title, { bold: true, size: 10.5, color: C.ink, gap: 0.15 });
    for (const t of items) doc.text(`• ${t}`, { color, indent: 8, gap: 0.15 });
    doc.moveDown(4);
  };
  const bar = (label: string, score100: number | null) => {
    doc.room(26);
    const y = doc.y;
    doc.line(label, { size: 9.5, bold: true, width: doc.width - 90 });
    doc.line(score100 === null ? "Not scored" : `${score100}/100`, { size: 9.5, bold: true, align: "right" });
    const by = y + 14;
    doc.rect(doc.left, by, doc.width, 5, C.bar);
    if (score100 !== null) doc.rect(doc.left, by, (doc.width * Math.max(0, Math.min(100, score100))) / 100, 5, tone(score100));
    doc.y = by + 9;
  };

  // Header
  doc.text(`${company} · AI interview report · Confidential`, { size: 9, color: C.muted, gap: 0.2 });
  doc.text(i.candidate.name || "Candidate", { size: 20, bold: true, color: C.ink, gap: 0.2 });
  doc.text(`${i.position} · ${experienceTypeLabel[i.experienceType]} interview${i.mode === "text" ? " · written" : ""}${i.attempt > 1 ? ` · attempt ${i.attempt}` : ""}`, { size: 11, color: C.muted, gap: 0.6 });

  row("Status", `${interviewStatusLabel[i.status]}${i.endedBy === "time_limit" ? " (ended by the time limit)" : ""}`);
  if (!shared) {
    row("Email", i.candidate.email);
    row("Phone", i.candidate.phone);
    row("Experience (application)", i.candidate.experience);
  }
  row("Scheduled", when(i.schedule?.startsAt));
  row("Started", when(i.startedAt));
  row("Completed", when(i.completedAt));

  // HR decision
  if (!shared) {
    heading("HR decision");
    const d = i.hr.decisions[i.hr.decisions.length - 1];
    if (d) {
      doc.text(`${hrDecisionLabel[d.kind]}${d.stage ? ` → ${d.stage}` : ""} · by ${d.by || "HR"} on ${when(d.at)}`, { bold: true });
      doc.text(d.note, { color: C.muted });
    } else doc.text("Not decided yet.", { color: C.muted });
    if (i.hr.recommendationOverride) doc.text(`HR override: ${recommendationLabel[i.hr.recommendationOverride]}${i.hr.overrideReason ? ` (${i.hr.overrideReason})` : ""}`, { color: C.muted });
    if (i.needsReview) doc.text('Marked "Needs review" by an automation rule (the AI score was below the review score).', { color: C.warn });
  }

  // AI score
  heading("AI score (a suggestion only)");
  const r = i.evaluation.result;
  if (r) {
    doc.room(60);
    doc.text(`${r.overall}/100`, { size: 26, bold: true, color: r.overall >= r.passingScore ? C.good : C.bad, gap: 0.1 });
    doc.text(`${r.overall >= r.passingScore ? "Above" : "Below"} the passing score (${r.passingScore}) · ${recommendationLabel[r.recommendation]}`, { bold: true, gap: 0.15 });
    const answered = i.answers.filter((a) => !a.skipped).length;
    doc.text(`${answered} of ${i.questions.length} questions answered${typeof r.testScore === "number" ? ` · test ${r.testScore}%` : ""}`, { size: 9, color: C.muted, gap: 0.5 });
    doc.text("Score by area", { bold: true, size: 10.5, color: C.ink, gap: 0.3 });
    for (const { key: k, label, weight } of criteriaRowsOf(i.config)) {
      const c = r.criteria[k];
      bar(`${label} (${weight}%)`, typeof c?.score === "number" ? Math.round(c.score) : null);
      doc.text(c?.evidence, { size: 8.5, color: C.muted, gap: 0.4 });
    }
    if (r.summary) {
      doc.room(30);
      doc.text("Summary", { bold: true, size: 10.5, color: C.ink, gap: 0.15 });
      doc.text(r.summary, { gap: 0.5 });
    }
    const sections = Object.keys(r.sections).filter((s) => typeof r.sections[s] === "number");
    if (sections.length) {
      doc.room(30);
      doc.text("Score by interview section", { bold: true, size: 10.5, color: C.ink, gap: 0.3 });
      for (const s of sections) bar(`${sectionNameOf(s, i.config)} (${i.questions.filter((q) => q.section === s && !q.followUpOf).length} questions)`, Math.round(r.sections[s]!));
      doc.moveDown(4);
    }
    bullets("Strengths", r.strengths);
    bullets("Concerns", r.weaknesses);
    bullets("Skill gaps for this role", r.skillGaps, C.warn);
    bullets("Training areas (if hired)", r.training);
    bullets("Things to keep in mind", r.caveats, C.muted);
    doc.text(`Scored ${when(i.evaluation.at)}. Review the answers before deciding: a person makes every hiring decision.`, { size: 8, color: C.muted });
  } else {
    const s = i.evaluation.state;
    doc.text(s === "failed" ? `Not scored: ${i.evaluation.error || "the AI could not score this interview"}.` : s === "pending" || s === "running" ? "Being scored." : "Not scored.", { color: C.muted });
  }

  // Test
  const mcq = i.mcq;
  if (mcq?.submittedAt) {
    const correct = mcq.questions.filter((q) => mcq.answers?.[q.id] === q.correctIndex).length;
    heading(`Multiple-choice test: ${correct} of ${mcq.questions.length} correct${mcq.autoSubmitted ? " (time ran out)" : ""}`);
    if (!shared) {
      mcq.questions.forEach((q, n) => {
        const picked = mcq.answers?.[q.id];
        const verdict = picked === null || picked === undefined ? "not answered" : picked === q.correctIndex ? "correct" : "wrong";
        doc.room(30);
        doc.text(`${n + 1}. ${q.question}`, { bold: true, size: 9.5, gap: 0.1 });
        doc.text(`Chosen: ${picked === null || picked === undefined ? "-" : q.options[picked]} (${verdict}) · Correct: ${q.options[q.correctIndex]}`, {
          size: 9, indent: 10, gap: 0.3, color: verdict === "correct" ? C.good : verdict === "wrong" ? C.bad : C.muted,
        });
      });
    }
  }

  // Transcript
  heading("Transcript");
  if (!i.questions.length) doc.text("No questions were asked yet.", { color: C.muted });
  const answerOf = new Map(i.answers.map((a) => [a.questionId, a]));
  const scoreOf = new Map((r?.questions ?? []).map((q) => [q.questionId, q]));
  let n = 0;
  for (const q of i.questions) {
    const follow = Boolean(q.followUpOf);
    if (!follow) n++;
    const indent = follow ? 14 : 0;
    doc.room(40);
    doc.text(follow ? `Follow-up to question ${n}` : `Question ${n} · ${sectionNameOf(q.section, i.config)}${q.fromHr ? " · HR question" : ""}`, { size: 8.5, color: C.muted, bold: true, gap: 0.05, indent });
    doc.text(q.text, { bold: true, size: 9.5, gap: 0.1, indent });
    const a = answerOf.get(q.id);
    doc.text(!a ? "Not answered." : a.skipped || !a.text.trim() ? "Skipped by the candidate." : a.text, { size: 9.5, color: a && !a.skipped ? C.text : C.warn, gap: 0.05, indent });
    if (a && !a.skipped) doc.text(`(${INPUT[a.input]})`, { size: 8, color: C.muted, gap: 0.15, indent });
    const s = scoreOf.get(q.id);
    if (s) doc.text(`AI score for this question: ${s.score}/10${s.comment ? ` · ${s.comment}` : ""}`, { size: 8.5, color: tone(s.score * 10), gap: 0.4, indent });
    else doc.moveDown(4);
  }

  // Warnings
  heading(`Things to check (${i.flags.length})`);
  if (!i.flags.length) doc.text("None recorded.", { color: C.muted });
  else {
    doc.text("Recorded during the interview for review. They are not proof of anything and never reject a candidate by themselves.", { size: 8.5, color: C.muted, gap: 0.3 });
    for (const fl of i.flags.slice(0, 100)) doc.text(`• ${cheatFlagLabel[fl.kind] ?? fl.kind}${fl.detail ? ` (${fl.detail})` : ""} · ${when(fl.at)}`, { size: 9, indent: 6, gap: 0.1 });
    if (i.flags.length > 100) doc.text(`… and ${i.flags.length - 100} more (see the panel).`, { size: 9, color: C.muted });
  }
}

/** The PDF for one or more interviews (a new page each), in the given order. */
export function buildInterviewsPdf(interviews: ReportInterview[], opts: { company: string; by?: string; shared?: boolean; timeZone?: string }): Buffer {
  const doc = new PdfDoc({ title: `${opts.company} AI interview report`, author: opts.company });
  interviews.forEach((i, n) => {
    if (n) doc.addPage();
    drawInterview(doc, i, opts.company, !!opts.shared);
  });
  // The footer: the given zone, else the first interview's.
  const stamp = whenIn(companyZone({ timeZone: opts.timeZone || interviews[0]?.config?.timeZone }))(new Date());
  return doc.toBuffer((p, count) => `${opts.company} · AI interview report · Confidential${opts.by ? ` · downloaded by ${opts.by}` : ""} · ${stamp} · Page ${p} of ${count}`);
}

export const fileSlug = (s: string) =>
  String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "candidate";
