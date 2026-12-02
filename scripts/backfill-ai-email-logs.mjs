// QA #31 and #44: Email logs showed "129 sent, 0 failed" while AI notifications listed failed
// AI interview emails. Older code wrote AI interview emails only to aiNotificationLogs, so they
// never reached Email logs (new emails are logged in both). This copies each past AI interview
// EMAIL (sent or failed) that has no Email logs line yet into emailLogs.
//
// The copied lines carry no "retry" field, so the email retry worker never sends them again:
// this only fills in the history, it sends nothing. Each copy's id is "ai-<notification id>",
// so running the script twice adds nothing new.
//
// Dry run by default (lists what it would add, writes nothing):
//   node scripts/backfill-ai-email-logs.mjs
// Write the lines:
//   node scripts/backfill-ai-email-logs.mjs --apply
import { MongoClient } from "mongodb";
import { existsSync, readFileSync } from "node:fs";

const APPLY = process.argv.includes("--apply");

// .env.local when it has values, else .env (like the other scripts)
const envText = [".env.local", ".env"].map((f) => (existsSync(f) ? readFileSync(f, "utf8") : "")).find((t) => /^MONGODB_URI=/m.test(t)) ?? "";
const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")])
);
const uri = process.env.MONGODB_URI || env.MONGODB_URI;
const dbName = process.env.MONGODB_DB || env.MONGODB_DB || undefined;
if (!uri) {
  console.error("MONGODB_URI is not set (.env.local / .env).");
  process.exit(1);
}

// The same mapping as src/lib/ai-interview/notify.ts (EMAIL_LOG_KIND).
const EMAIL_LOG_KIND = {
  invite: "ai_invite", reminder: "ai_reminder", continue: "ai_reminder", missed: "ai_reminder",
  rescheduled: "ai_update", cancelled: "ai_update", completed: "ai_completed", deadline_changed: "ai_update",
  hr_evaluation: "ai_hr_notice", decision_next_round: "ai_decision", decision_hold: "ai_decision", decision_reject: "ai_decision",
};
// The same names as src/lib/ai-interview/templates.ts (notificationKindLabel), used as the subject
// because the old notification lines did not keep the email's subject.
const KIND_LABEL = {
  invite: "Interview invitation", reminder: "Interview reminder", continue: "Continue your interview", missed: "Missed interview: pick a new time",
  rescheduled: "Interview rescheduled", cancelled: "Interview cancelled", completed: "Interview received", deadline_changed: "Interview deadline changed",
  hr_evaluation: "Evaluation ready (to HR)", decision_next_round: "Decision: next round", decision_hold: "Decision: on hold", decision_reject: "Decision: not selected",
};
// The same list as src/lib/applications-validation.ts (APPLICATION_STATUSES).
const STATUSES = new Set([
  "new", "reviewing", "shortlisted", "interview-scheduled", "rescheduled", "no-show", "next-round", "on-hold",
  "selected", "rejected", "offer-issued", "offer-accepted", "offer-declined", "hired", "not-joined",
]);

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
try {
  await client.connect();
  const db = client.db(dbName);
  const notes = await db
    .collection("aiNotificationLogs")
    .find({ channel: "email", status: { $in: ["sent", "delivered", "read", "failed"] } }, { projection: { body: 0, html: 0, text: 0 } })
    .sort({ createdAt: 1 })
    .toArray();
  const emailLogs = db.collection("emailLogs");
  const interviews = new Map();
  const apps = new Map();
  let toAdd = 0;
  let already = 0;
  let unknownKind = 0;
  const docs = [];
  for (const n of notes) {
    const kind = EMAIL_LOG_KIND[n.kind];
    if (!kind) {
      unknownKind++;
      continue;
    }
    const at = new Date(n.sentAt ?? n.createdAt ?? Date.now());
    const id = `ai-${n._id}`;
    // Already in Email logs: this copy, or the line the newer code wrote for the same email
    // (same interview, type and address within 5 minutes).
    const near = { $gte: new Date(at.getTime() - 5 * 60_000), $lte: new Date(at.getTime() + 5 * 60_000) };
    const exists =
      (await emailLogs.findOne({ _id: id }, { projection: { _id: 1 } })) ??
      (await emailLogs.findOne({ "details.aiInterview": n.interviewId, kind, to: n.recipient, at: near }, { projection: { _id: 1 } }));
    if (exists) {
      already++;
      continue;
    }
    if (!interviews.has(n.interviewId)) {
      interviews.set(n.interviewId, await db.collection("aiInterviews").findOne({ _id: n.interviewId }, { projection: { position: 1, candidate: 1 } }));
    }
    const i = interviews.get(n.interviewId);
    const appId = n.applicationId ?? "";
    if (appId && !apps.has(appId)) apps.set(appId, await db.collection("applications").findOne({ _id: appId }, { projection: { status: 1 } }));
    const status = STATUSES.has(apps.get(appId)?.status) ? apps.get(appId).status : "new";
    const failed = n.status === "failed";
    const doc = {
      _id: id,
      kind,
      to: n.recipient ?? "",
      subject: KIND_LABEL[n.kind] ?? n.kind,
      applicationId: appId,
      applicantName: n.candidateName ?? i?.candidate?.name ?? "",
      applicantEmail: i?.candidate?.email ?? (kind === "ai_hr_notice" ? "" : n.recipient ?? ""),
      position: i?.position ?? "",
      status,
      result: failed ? "failed" : "sent",
      ...(failed && n.error ? { error: String(n.error).slice(0, 500) } : {}),
      sentBy: "",
      details: { aiInterview: n.interviewId, copiedFrom: "AI notifications (logged before Email logs covered AI interview emails)" },
      at,
    };
    docs.push(doc);
    toAdd++;
    console.log(`${APPLY ? "ADD " : "WOULD ADD"} ${at.toISOString()}  ${doc.result.padEnd(6)}  ${kind.padEnd(13)}  ${doc.to}  ${doc.applicantName} · ${doc.position}${doc.error ? `  (${doc.error})` : ""}`);
  }
  if (APPLY && docs.length) {
    // Insert one by one so a line added meanwhile (duplicate _id) is skipped, not fatal.
    for (const d of docs) {
      try {
        await emailLogs.insertOne(d);
      } catch (e) {
        if (e?.code !== 11000) throw e;
      }
    }
  }
  console.log(`\n${notes.length} AI interview email notification(s) checked: ${toAdd} ${APPLY ? "added to" : "would be added to"} Email logs, ${already} already there${unknownKind ? `, ${unknownKind} of an unknown type skipped` : ""}.`);
  if (!APPLY && toAdd) console.log("Dry run: nothing was written. Run again with --apply to add them.");
} catch (e) {
  console.error("Failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.close();
}
