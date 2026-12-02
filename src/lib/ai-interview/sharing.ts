import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { hasDatabaseUrl } from "@/lib/db/client";
import { newToken } from "./crypto";
import { interviewBaseUrl } from "./notify";
import { listSegments } from "./recordings";
import { audit, col, getInterview, type InterviewRecord, type ShareRecord } from "./store";
import {
  MAX_SHARES, SHARE_MAX_HOURS, SHARE_MIN_HOURS, SHARE_NOT_VALID, SHARE_TOKEN_RE, isShareable, shareRow, shareStatus, sharedReport,
  type ShareRow, type SharedReport,
} from "./sharing-view";

// "Share with a hiring manager" (GrowthValley v3). HR makes a read-only link
// to one interview's report, valid 24 hours to 30 days, optionally with the
// recording. The secret (32 random bytes) is shown once; only its hash is
// stored, in the session's `shares`. Every view is in the audit trail, and HR
// can revoke a link at any time. Server-only.

const HOUR = 3600_000;
export const hashShareToken = (token: string) => createHash("sha256").update(`ai-interview-share|${token}`).digest("hex");
export const shareLink = (token: string) => `${interviewBaseUrl()}/interview/shared/${token}`;

export async function createShare(id: string, opts: { hours: number; includeRecording: boolean }, by: string): Promise<{ url: string; expiresAt: Date; id: string }> {
  const hours = Math.floor(Number(opts.hours));
  if (!Number.isInteger(hours) || hours < SHARE_MIN_HOURS || hours > SHARE_MAX_HOURS) throw new Error("The link must work for 24 to 720 hours (1 to 30 days).");
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  if (!isShareable(i)) throw new Error("Only an interview the candidate has taken (completed, or ended with answers) can be shared.");
  const token = newToken();
  const now = new Date();
  const share: ShareRecord = {
    id: randomUUID(), tokenHash: hashShareToken(token), createdAt: now, createdBy: by,
    expiresAt: new Date(now.getTime() + hours * HOUR), includeRecording: !!opts.includeRecording, views: 0,
  };
  const res = await col().updateOne(
    { _id: id, $expr: { $lt: [{ $size: { $ifNull: ["$shares", []] } }, MAX_SHARES] } },
    { $push: { shares: share }, $set: { updatedAt: now } } as never
  );
  if (!res.modifiedCount) throw new Error(`This interview already has ${MAX_SHARES} shared links. Revoke old ones first.`);
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "shared", by, detail: `Report link for a hiring manager, valid ${hours} hours${share.includeRecording ? ", with the recording" : ""}` });
  return { url: shareLink(token), expiresAt: share.expiresAt, id: share.id };
}

/** Every link made for the interview, newest first, without the secret. */
export const listShares = (i: Pick<InterviewRecord, "shares">): ShareRow[] => (i.shares ?? []).map((s) => shareRow(s)).reverse();

export async function revokeShare(id: string, shareId: string, by: string): Promise<void> {
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  const now = new Date();
  // $elemMatch: the same share must be the one not revoked yet.
  const res = await col().updateOne(
    { _id: id, shares: { $elemMatch: { id: String(shareId), revokedAt: { $exists: false } } } },
    { $set: { "shares.$.revokedAt": now, "shares.$.revokedBy": by, updatedAt: now } } as never
  );
  if (!res.modifiedCount) throw new Error("This link does not exist or was already revoked.");
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "share_revoked", by, detail: "Report link revoked" });
}

export class ShareNotValid extends Error {
  constructor() {
    super(SHARE_NOT_VALID);
  }
}

/**
 * The interview and share for a link, after counting the view, or ShareNotValid
 * (malformed, unknown, revoked, expired, consent withdrawn). `view`: what was opened, for the audit trail.
 */
export async function openShared(token: string, view: "page" | "pdf" | "recording" | null): Promise<{ i: InterviewRecord; share: ShareRecord }> {
  if (!hasDatabaseUrl() || !SHARE_TOKEN_RE.test(String(token || ""))) throw new ShareNotValid();
  const hash = hashShareToken(token);
  const doc = await col().findOne({ "shares.tokenHash": hash });
  const share = doc?.shares?.find((s) => s.tokenHash === hash);
  // Consent withdrawn: the report is no longer shown (as on GrowthValley).
  if (!doc || shareStatus(share) !== "ok" || !share || doc.withdrawnAt) throw new ShareNotValid();
  const { _id, ...rest } = doc;
  const i = { ...rest, id: _id } as InterviewRecord;
  if (view === "page" || view === "pdf") {
    const now = new Date();
    await col().updateOne({ _id, shares: { $elemMatch: { id: share.id } } }, { $inc: { "shares.$.views": 1 }, $set: { "shares.$.lastViewedAt": now } } as never);
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "shared_view", by: "Hiring manager (shared link)", detail: view === "pdf" ? "Shared report downloaded as PDF" : "Shared report opened" });
  }
  return { i, share };
}

/** The shared page's content. */
export async function openSharedReport(token: string): Promise<SharedReport> {
  const { i, share } = await openShared(token, "page");
  let segments: number[] = [];
  if (share.includeRecording && !i.recording.deletedAt) segments = (await listSegments(i.id).catch(() => [])).map((s) => s.segment);
  return sharedReport(i, { ...share, views: (share.views ?? 0) + 1 }, segments);
}

/** The hiring manager's copy of the interview for the PDF: no contact details, HR decision or notes. */
export function redactForShare(i: InterviewRecord): InterviewRecord {
  return {
    ...i,
    candidate: { ...i.candidate, email: "", phone: "", experience: "", location: "" },
    hr: { comments: [], decisions: [], current: null },
    needsReview: undefined,
    shares: undefined,
    askLog: undefined,
  };
}

