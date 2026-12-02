import { ENV_USER_ID, type SessionUser } from "@/lib/admin-auth";
import { listApplications } from "@/lib/applications-store";
import { interviewStartsAt, listInterviews } from "@/lib/interviews-store";
import { listApplicantReplies, REPLY_WINDOW_DAYS } from "@/lib/inbox-replies";
import { getSmtpConfig, getSmtpConfigFor } from "@/lib/smtp-settings";
import { getProfile } from "@/lib/profiles-store";
import { todayInIndia } from "@/lib/careers-shared";
import { freshApplications, unreadCount } from "@/lib/admin-notifications";
import { needsActionCounts } from "@/lib/needs-action";
import { NEEDS_ACTION_SHORT } from "@/lib/needs-action-rules";

// The admin top bar's notification bell: new job applications (last 3 days),
// today's interviews, applicants' emails to HR (last week, read from the
// inbox) and a daily reminder when applicants wait too long at a step (the
// dashboard's "Needs action"). Server-only; the bell loads it through a server action.

export type NotificationKind = "application" | "interview" | "reply" | "reminder";

export type AdminNotification = {
  key: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  /** when it happened, ms since epoch (an interview's is when it was scheduled) */
  at: number;
  /** HH:MM for today's interviews, else "" (the bell shows "x min ago") */
  time: string;
  /** when today's interview starts (ms since epoch), for "Starts in N min" */
  startsAt?: number;
  href: string;
  /** newer than the user's last "Mark all as read" */
  unread: boolean;
};

export type NotificationFeed = {
  items: AdminNotification[];
  unread: number;
  /** problems reading the database or a mailbox */
  problems: string[];
  /** false when no HR email (SMTP) is set up, so replies can't be read */
  mailbox: boolean;
};

export const APPLICATION_DAYS = 3;
export { REPLY_WINDOW_DAYS };
const MAX_ITEMS = 30;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export async function getNotifications(me: SessionUser): Promise<NotificationFeed> {
  const today = todayInIndia();
  // The owner ("env") has no own settings: only the HR mailbox.
  const [hr, own] = await Promise.all([getSmtpConfig(), me.id === ENV_USER_ID ? null : getSmtpConfigFor(me.id)]);
  // The HR mailbox, plus the user's own when they send from it (replies to their emails land there).
  const mailboxes = [hr?.config, own?.source === "user" ? own.config : undefined].filter((c) => !!c);
  const windowStart = addDays(today, -(APPLICATION_DAYS - 1));
  const [applications, interviews, replies, profile, waiting] = await Promise.all([
    listApplications({ from: windowStart, to: today, pageSize: MAX_ITEMS }),
    listInterviews({ from: today, to: today }),
    mailboxes.length ? listApplicantReplies(mailboxes) : Promise.resolve({ items: [], error: undefined }),
    getProfile(me),
    // counts only (cheap); a failure just leaves the reminder out
    needsActionCounts().catch(() => []),
  ]);
  const seen = profile.notificationsSeenAt?.getTime() ?? 0;

  type Draft = Omit<AdminNotification, "unread">;
  // Today's interviews first (in time order), then everything else, newest first.
  // A cancelled interview isn't happening, nor one with a rejected applicant, so they aren't listed (as on GrowthValley).
  const pinned: Draft[] = interviews.items.filter((i) => !i.cancelled && i.status !== "rejected").map((i) => ({
    key: `i-${i.applicationId}`,
    kind: "interview",
    title: `${i.name} · ${i.position}`,
    detail: [i.mode, i.venue].filter(Boolean).join(" · ") || "Interview scheduled for today",
    at: new Date(i.scheduledAt).getTime(),
    time: i.time,
    ...(interviewStartsAt(i) ? { startsAt: interviewStartsAt(i)! } : {}),
    href: `/admin/applications/${i.applicationId}`,
  }));
  // Reminder (QA #5): applicants waiting too long at a step. Dated the start of today, so it
  // is new again each day until they are moved on, and "Mark all as read" clears it for the day.
  const waitingTotal = waiting.reduce((n, r) => n + r.count, 0);
  if (waitingTotal > 0) {
    pinned.push({
      key: `w-${today}`,
      kind: "reminder",
      title: `${waitingTotal} ${waitingTotal === 1 ? "applicant is" : "applicants are"} waiting too long`,
      detail: waiting.filter((r) => r.count > 0).map((r) => `${r.count} ${NEEDS_ACTION_SHORT[r.key]}`).join(" · "),
      at: Date.parse(`${today}T00:00:00+05:30`),
      time: "",
      href: "/admin#needs-action-heading",
    });
  }
  const feed: Draft[] = [
    ...applications.items.map((a): Draft => ({
      key: `a-${a.id}`,
      kind: "application",
      title: `${a.name} applied for ${a.position}`,
      detail: [a.experience, a.location].filter(Boolean).join(" · "),
      at: a.createdAt.getTime(),
      time: "",
      href: `/admin/applications/${a.id}`,
    })),
    ...replies.items.map((r): Draft => ({
      key: `r-${r.id}`,
      kind: "reply",
      title: `${r.fromName || r.fromEmail} sent a message`,
      detail: `${r.subject || "(no subject)"}${r.position ? ` · ${r.position}` : ""}`,
      at: r.receivedAt.getTime(),
      time: "",
      // opens the chat with this applicant in Email logs
      href: `/admin/email-logs?chat=${encodeURIComponent(r.fromEmail)}`,
    })),
  ].sort((a, b) => b.at - a.at);

  // Capped at MAX_ITEMS (applications are fetched only that far, too). The bell
  // has no "show more", so older items and their unread state are simply not
  // listed; the full lists are in Applications and Email logs.
  const items = [...pinned, ...feed].slice(0, MAX_ITEMS).map((n) => ({ ...n, unread: n.at > seen }));
  return {
    items,
    unread: unreadCount(items, freshApplications(seen, windowStart, applications.total, applications.items.map((a) => a.createdAt.getTime()))),
    problems: [applications.dbError, interviews.dbError, replies.error].filter((p): p is string => !!p),
    mailbox: mailboxes.length > 0,
  };
}
