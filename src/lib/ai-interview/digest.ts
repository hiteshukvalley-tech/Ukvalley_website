import "server-only";
import { escapeHtml, hasMailer, sendMail } from "@/lib/mailer";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { getSiteSettings } from "@/lib/settings";
import { API_URL } from "@/lib/site-origin";
import { digestDue, digestEmpty, digestSubject, digestText, istDate, type DigestData, type DigestRow } from "./digest-text";
import { getAiSettings } from "./settings-store";
import { companyZone } from "./types";
import { col, queueFilter, type InterviewRecord } from "./store";
import { logAiEmail } from "./notify";
import { needsAction } from "@/lib/needs-action";

// Sends the daily digest to HR once a day (Settings → Daily digest email, at
// its hour, in the company time zone). The day is claimed first (atomic, in the settings
// collection), so two servers or two ticks never send it twice. Nothing to
// report: nothing is sent (the day still counts). Server-only.

const HOUR = 3600_000;
type ClaimDoc = { _id: string; lastDate?: string; at?: Date; result?: string };
const claims = () => getDb().collection<ClaimDoc>("aiInterviewSettings");

const row = (i: Pick<InterviewRecord, "candidate" | "position" | "evaluation" | "status" | "schedule">): DigestRow => ({
  name: i.candidate.name,
  position: i.position,
  score: i.evaluation?.result?.overall ?? null,
  status: i.status,
  closesAt: i.schedule?.closesAt ?? null,
});

export async function digestData(now = new Date()): Promise<DigestData> {
  const since = new Date(now.getTime() - 24 * HOUR);
  const soon = new Date(now.getTime() + 24 * HOUR);
  const projection = { candidate: 1, position: 1, evaluation: 1, status: 1, schedule: 1 };
  const awaitingFilter = queueFilter("awaiting_decision");
  const [completed, awaitingCount, awaiting, noShows, expiring, priority] = await Promise.all([
    col().find({ status: "completed", completedAt: { $gte: since, $lte: now } }, { projection }).sort({ completedAt: -1 }).limit(50).toArray(),
    col().countDocuments(awaitingFilter),
    col().find(awaitingFilter, { projection }).sort({ "evaluation.result.overall": -1, completedAt: 1 }).limit(10).toArray(),
    col().find({ status: "missed", "schedule.closesAt": { $gte: since, $lte: now } }, { projection }).sort({ "schedule.closesAt": -1 }).limit(50).toArray(),
    col().find({ status: { $in: ["scheduled", "interrupted", "in_progress"] }, "schedule.closesAt": { $gt: now, $lte: soon } }, { projection }).sort({ "schedule.closesAt": 1 }).limit(50).toArray(),
    col().find({ "automation.priority": true, "automation.at": { $gte: since, $lte: now } }, { projection }).sort({ "evaluation.result.overall": -1 }).limit(20).toArray(),
  ]);
  const map = (list: unknown[]) => list.map((d) => row(d as InterviewRecord));
  // The Dashboard's "Needs action" counts; a failure here never stops the digest.
  const waiting = await needsAction(now.getTime()).then((n) => n.rules.map((r) => ({ label: r.label, count: r.count })), () => []);
  return { completed: map(completed), awaitingCount, awaiting: map(awaiting), noShows: map(noShows), expiring: map(expiring), priority: map(priority), needsAction: waiting };
}

/** Returns "sent" | "failed" | "empty" | null (not due, already sent, or no mail server). Never throws. */
export async function runDigest(now = new Date()): Promise<string | null> {
  try {
    if (!hasDatabaseUrl()) return null;
    const { settings } = await getAiSettings();
    // Sent also while AI interviews are off: it carries the Dashboard's "Needs action" counts too.
    if (settings.digestEnabled === false) return null;
    const tz = companyZone(settings);
    const today = istDate(now, tz);
    const saved = await claims().findOne({ _id: "digest" });
    if (!digestDue({ enabled: true, hour: settings.digestHour ?? 9, lastDate: saved?.lastDate, now, timeZone: tz })) return null;
    if (!(await hasMailer())) return null;
    try {
      const claimed = await claims().findOneAndUpdate({ _id: "digest", lastDate: { $ne: today } }, { $set: { lastDate: today, at: now } }, { upsert: true, returnDocument: "after" });
      if (!claimed) return null;
    } catch (e) {
      if ((e as { code?: number })?.code === 11000) return null; // claimed by another server
      throw e;
    }
    const all = await digestData(now);
    // AI interviews off: only the Needs action part.
    const d = settings.enabled ? all : { completed: [], awaitingCount: 0, awaiting: [], noShows: [], expiring: [], priority: [], needsAction: all.needsAction };
    if (digestEmpty(d)) {
      await claims().updateOne({ _id: "digest" }, { $set: { result: "empty" } });
      return "empty";
    }
    const site = await getSiteSettings();
    const to = site.hr.email || site.email;
    const text = digestText(d, { company: site.name, panelUrl: `${API_URL}/admin/ai-interviews/inbox`, timeZone: tz, dashboardUrl: `${API_URL}/admin` });
    let result = "sent";
    const subject = `${d.priority?.length ? "PRIORITY: " : ""}${digestSubject(d)}`;
    try {
      await sendMail({ to, subject, text, html: `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapeHtml(text)}</pre>` });
      await logAiEmail(null, { kind: "ai_digest", to, subject, result: "sent", body: text });
    } catch (e) {
      result = "failed";
      console.error("[ai-interview] daily digest failed:", e instanceof Error ? e.message : e);
      await logAiEmail(null, { kind: "ai_digest", to, subject, result: "failed", error: e instanceof Error ? e.message : String(e), body: text }, { autoRetry: true });
    }
    await claims().updateOne({ _id: "digest" }, { $set: { result } });
    return result;
  } catch (e) {
    console.error("[ai-interview] daily digest:", e instanceof Error ? e.message : e);
    return null;
  }
}
