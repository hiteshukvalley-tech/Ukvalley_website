"use client";

import type { PortalState } from "@/lib/ai-interview/portal";

// Requests of the candidate's page to POST /interview/<token>/api/<action>
// (the link is the key), the server's clock, and warnings for HR. As on
// GrowthValley (interview/api.js).

let token = "";
/** Set once by the portal. */
export const setPortalToken = (t: string) => {
  token = t;
};

// The server's clock: responses carry `serverNow`, so timers (the test
// countdown, the time limit) follow the server even when this computer's clock is wrong.
let clockOffset = 0;
/** The server's current time in ms (this computer's clock corrected by the last `serverNow`). */
export const serverTime = () => Date.now() + clockOffset;
export const noteServerNow = (iso: string | undefined | null, sentAt: number) => {
  const at = Date.parse(iso ?? "");
  if (Number.isFinite(at)) clockOffset = at - (sentAt + Date.now()) / 2;
};

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// HR can send a new link ("Resend with a new link"): the old token then answers 404 "This interview
// link is not valid…". The page was loaded with this token, so such a 404 means the link was
// replaced while the page was open: listeners (the portal) switch to a clear message (GrowthValley's onLinkReplaced).
const replacedListeners = new Set<() => void>();
const LINK_GONE_RE = /replaced|link is not valid/i;
/** Calls `fn` when the server says this link was replaced. Returns the unsubscribe function. */
export const onLinkReplaced = (fn: () => void) => {
  replacedListeners.add(fn);
  return () => {
    replacedListeners.delete(fn);
  };
};
/** A 404 for this token: tells the listeners. Also for requests made without call() (recording uploads). */
export const reportLinkGone = (status: number, message = ""): boolean => {
  if (status !== 404 || !LINK_GONE_RE.test(message)) return false;
  replacedListeners.forEach((fn) => fn());
  return true;
};

// Every start allowed for this interview is used (429 from the starts rule, not a rate limit):
// trying again cannot help, so the portal switches to "Interview paused" (GrowthValley's onStartsUsed).
const startsUsedListeners = new Set<(state: PortalState | undefined) => void>();
const STARTS_USED_RE = /used every start/i;
/** Calls `fn` (with the new state when the server sent it) when the server says every start is used. Returns the unsubscribe function. */
export const onStartsUsed = (fn: (state: PortalState | undefined) => void) => {
  startsUsedListeners.add(fn);
  return () => {
    startsUsedListeners.delete(fn);
  };
};

export type ApiResult = {
  ok: boolean;
  state?: PortalState;
  message?: string;
  segment?: number;
  link?: string;
  status?: number;
  offline?: boolean;
  serverNow?: string;
  /** every start allowed is used (429): never retried */
  startsUsed?: boolean;
};

/** One request. Never throws: offline is { ok: false, offline: true }. */
export async function call(action: string, body: Record<string, unknown> = {}, opts: { keepalive?: boolean } = {}): Promise<ApiResult> {
  const sentAt = Date.now();
  try {
    const res = await fetch(`/interview/${token}/api/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: opts.keepalive,
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({ ok: false, message: "Unexpected response." }))) as ApiResult;
    noteServerNow(data.state?.serverNow ?? data.serverNow, sentAt);
    if (!data.ok) reportLinkGone(res.status, data.message);
    if (!data.ok && res.status === 429 && STARTS_USED_RE.test(data.message ?? "")) {
      data.startsUsed = true;
      startsUsedListeners.forEach((fn) => fn(data.state));
    }
    return { ...data, status: res.status };
  } catch {
    return { ok: false, offline: true, message: "We could not reach our server. Check your internet connection and try again." };
  }
}

/** Worth trying again later: no connection, rate limit or a server error. */
export const retryable = (r: ApiResult) => !r.startsUsed && (!!r.offline || r.status === 408 || r.status === 429 || (r.status ?? 0) >= 500);

/** Fire-and-forget warning for HR (tab switch, camera off…); never interrupts the candidate. */
export const sendFlag = (kind: string, extra: { durationSec?: number; note?: string } = {}) => void call("flag", { kind, ...extra }, { keepalive: true });

/** The AI interviewer's voice for one question (MP3 bytes), or throws (then the browser's voice is used). */
export async function fetchVoice(index: number): Promise<ArrayBuffer> {
  const res = await fetch(`/interview/${token}/voice/${index}`, { cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error(`Voice not available (${res.status})`), { status: res.status });
  return res.arrayBuffer();
}

/** A short-lived Deepgram token for one "Start speaking". */
export async function speechToken(): Promise<{ url: string; accessToken: string }> {
  const r = await call("speech_token");
  const speech = (r as ApiResult & { speech?: { url: string; accessToken: string } }).speech;
  if (!r.ok || !speech) throw Object.assign(new Error("speech token"), { status: r.status });
  return speech;
}
