import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { hrSmtpStatus } from "@/lib/smtp-settings";
import { HEALTH_WINDOW_MS, explainMailError, healthStatus, type EmailHealth } from "@/lib/email-health-shared";

// Email health (GrowthValley's emailHealthService), from Ukvalley's email log:
// the automatic emails are the log lines with no sender (sentBy ""). The panel
// shows a red note while they keep failing (e.g. the Gmail App password
// stopped working), with what to do. Server-only.
//
// The AI interview emails (invitations, reminders) are in their own log
// (aiNotificationLogs): they count too, and open interviews whose invitation
// email never went out can be sent again from the note (GrowthValley's
// "Send N invitation(s) again").

type LogDoc = { _id: string; sentBy: string; result: "sent" | "failed"; error?: string; at: Date };
type AiLogDoc = { _id: string; interviewId: string; channel: string; kind: string; status: string; error?: string; createdAt: Date };
const AI_LOG = "aiNotificationLogs";
/** Statuses of an interview whose invitation still matters (the candidate can still take it). */
const OPEN_INVITE_STATUSES = ["scheduled", "interrupted", "accommodation"];

let cache: { at: number; value: EmailHealth | null } | null = null;
const CACHE_MS = 60 * 1000;

/** The current email health, or null when it can't be read (no database). Cached for a minute. */
export async function emailHealth(): Promise<EmailHealth | null> {
  if (!hasDatabaseUrl()) return null;
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let value: EmailHealth | null = null;
  try {
    // The company mailbox: its set in use under Connected services, else the server's .env (GrowthValley's integration('smtp')).
    const hr = await hrSmtpStatus();
    const smtp = hr.resolved;
    const mailbox = smtp?.config.user ?? "";
    const mailboxSource = hr.source;
    // Any change of the company email under Connected services (add, edit, use, remove), as on GrowthValley.
    const mailboxChangedAt = hr.source === "panel" ? hr.changedAt : null;
    const db = getDb();
    const col = db.collection<LogDoc>("emailLogs");
    const ai = db.collection<AiLogDoc>(AI_LOG);
    const windowStart = new Date(Date.now() - HEALTH_WINDOW_MS);
    const auto = { sentBy: "", at: { $gte: windowStart } };
    const aiAuto = { channel: "email", kind: { $ne: "hr_message" }, createdAt: { $gte: windowStart } };
    const [lastSentLog, lastSentAi] = await Promise.all([
      col.findOne({ ...auto, result: "sent" }, { projection: { at: 1 }, sort: { at: -1 } }),
      ai.findOne({ ...aiAuto, status: { $in: ["sent", "delivered", "read"] } }, { projection: { createdAt: 1 }, sort: { createdAt: -1 } }),
    ]);
    // the last automatic email that went out, from either log
    const lastSentAt = [lastSentLog?.at, lastSentAi?.createdAt].filter((d): d is Date => !!d).sort((x, y) => y.getTime() - x.getTime())[0];
    const failFilter = { ...auto, result: "failed" as const, ...(lastSentAt ? { at: { $gt: lastSentAt } } : {}) };
    const aiFailFilter = { ...aiAuto, status: "failed", ...(lastSentAt ? { createdAt: { $gt: lastSentAt } } : {}) };
    const [logFailed, aiFailed, firstLog, lastLog, firstAi, lastAi] = await Promise.all([
      col.countDocuments(failFilter),
      ai.countDocuments(aiFailFilter),
      col.findOne(failFilter, { projection: { at: 1 }, sort: { at: 1 } }),
      col.findOne(failFilter, { projection: { at: 1, error: 1 }, sort: { at: -1 } }),
      ai.findOne(aiFailFilter, { projection: { createdAt: 1 }, sort: { createdAt: 1 } }),
      ai.findOne(aiFailFilter, { projection: { createdAt: 1, error: 1 }, sort: { createdAt: -1 } }),
    ]);
    const failedCount = logFailed + aiFailed;
    const firstAt = [firstLog?.at, firstAi?.createdAt].filter((d): d is Date => !!d).sort((x, y) => x.getTime() - y.getTime())[0];
    const lastIsAi = !!lastAi && (!lastLog || lastAi.createdAt > lastLog.at);
    const first = firstAt ? { at: firstAt } : null;
    const last = lastIsAi && lastAi ? { at: lastAi.createdAt, error: lastAi.error } : lastLog;
    const status = healthStatus({ configured: !!smtp, failedCount, lastFailedAt: last?.at ?? null, mailboxChangedAt });
    value = {
      status,
      mailbox,
      mailboxSource,
      mailboxChangedAt: mailboxChangedAt ? mailboxChangedAt.toISOString() : null,
      failedCount,
      since: status === "failing" && first ? first.at.toISOString() : null,
      advice: status === "off" ? explainMailError("not configured") : status === "failing" ? explainMailError(last?.error, mailbox) : "",
    };
  } catch {
    value = null;
  }
  cache = { at: Date.now(), value };
  return value;
}


export type UndeliveredInvite = { id: string; name: string; closesAt: string | null };

/**
 * Open AI interviews whose latest invitation email failed: the candidate never
 * got their link (GrowthValley's "N candidate(s) with an open AI interview
 * never received the invitation email"). At most 200.
 */
export async function undeliveredInvites(): Promise<UndeliveredInvite[]> {
  if (!hasDatabaseUrl()) return [];
  try {
    const db = getDb();
    const latest = await db
      .collection<AiLogDoc>(AI_LOG)
      .aggregate<{ _id: string; status: string }>([
        { $match: { channel: "email", kind: "invite", createdAt: { $gte: new Date(Date.now() - 30 * 24 * 3600_000) } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: "$interviewId", status: { $first: "$status" } } },
        { $match: { status: "failed" } },
        { $limit: 500 },
      ])
      .toArray();
    if (!latest.length) return [];
    const docs = await db
      .collection<{ _id: string; status: string; candidate?: { name?: string }; schedule?: { closesAt?: Date } | null }>("aiInterviews")
      .find(
        { _id: { $in: latest.map((l) => l._id) }, status: { $in: OPEN_INVITE_STATUSES }, "schedule.closesAt": { $gt: new Date() } },
        { projection: { "candidate.name": 1, "schedule.closesAt": 1 } }
      )
      .limit(200)
      .toArray();
    return docs.map((d) => ({ id: String(d._id), name: d.candidate?.name ?? "", closesAt: d.schedule?.closesAt ? d.schedule.closesAt.toISOString() : null }));
  } catch {
    return [];
  }
}

/** Forget the cached health (after invitations were sent again). */
export function resetEmailHealthCache() {
  cache = null;
}
