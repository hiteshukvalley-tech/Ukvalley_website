import { after } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { API_HOST, SITE_HOST } from "@/lib/site-origin";
import { isAnswerSource } from "@/lib/ai-interview/answer-check";
import { NO_STARTS_LEFT_TEXT, closedText, resumeCounts, selfExtendDaysOf, startsAllowedOf, startsUsedOf } from "@/lib/ai-interview/rules";
import {
  completeIfDone, completeInterview, finishForTime, pastTimeLimit, planDue, preparePlanInBackground, saveTestChoice, startTest, submitAnswer, submitTest, withdrawConsent,
} from "@/lib/ai-interview/lifecycle";
import { alertAccommodation, alertNoStartsLeft } from "@/lib/ai-interview/hr-tools";
import { CONSENT_ITEMS, CONSENT_VERSION, bindDevice, checkResume, consentCovers, deviceOk, interviewForToken, phaseOf, portalState, refreshDeviceCookie, requiredConsent, type ConsentItem } from "@/lib/ai-interview/portal";
import { CHUNK_MAX_BYTES, INTERVIEW_MAX_BYTES, SEGMENT_MAX, SEQ_MAX, recordedBytes, saveChunk } from "@/lib/ai-interview/recordings";
import { audit, getInterview, updateInterview, type InterviewRecord } from "@/lib/ai-interview/store";
import { SpeechError, speechSession } from "@/lib/ai-interview/speech";
import { ACCOMMODATION_NOTE_MAX, ANSWER_MAX, CLIENT_FLAG_KINDS, FLAGS_MAX, FLAG_LATE_MS, type CheatFlagKind } from "@/lib/ai-interview/types";

// The candidate portal's API: POST /interview/<token>/api/<action>.
// The token in the address is the credential; once the interview starts, the
// device cookie must match too. Every answer is checked against the server's
// own idea of the current question, so the client can't skip or reorder.

export const dynamic = "force-dynamic";
// A follow-up question is decided within an answer request (25 s at most); the questions are prepared after the response.
export const maxDuration = 300;

/** Recording chunks are still accepted this long after the interview ended (a slow upload, or a tab closed too early and reopened). */
const LATE_CHUNK_MS = 6 * 3600_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const fail = (message: string, status = 400, extra: Record<string, unknown> = {}) => json({ ok: false, message, ...extra }, status);

/** Requests must come from the portal page itself (blocks cross-site form posts). */
function sameSite(h: Headers): boolean {
  if (process.env.NODE_ENV === "development") return true;
  const source = h.get("origin") || h.get("referer");
  if (!source) return false;
  try {
    const host = new URL(source).hostname.toLowerCase();
    // The page must be on this server's own address (localhost when it runs
    // there) or on the site's addresses, not any other localhost app.
    const own = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim().replace(/:\d+$/, "").toLowerCase();
    return host === own || host === SITE_HOST || host === API_HOST;
  } catch {
    return false;
  }
}

// Per-link request budget (in memory, per instance): generous for chunk uploads, low enough to stop floods.
const WINDOW_MS = 60_000;
const LIMIT = 150;
const hits = new Map<string, number[]>();
function limited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    // Still full (a flood of made-up links within a minute): drop the oldest
    // keys so memory stays bounded. Map keeps insertion order.
    for (const k of hits.keys()) {
      if (hits.size <= 5000) break;
      if (k !== key) hits.delete(k);
    }
  }
  return recent.length > LIMIT;
}

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (text.length > 64 * 1024) return {};
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The candidate is still in the interview: lastActivityAt moves on (at most once a minute), so the time is not counted as a break. */
const stillHere = (id: string, now: Date) =>
  updateInterview(id, { $set: { lastActivityAt: now } }, { status: "in_progress", lastActivityAt: { $lt: new Date(now.getTime() - 60_000) } }).catch(() => null);

/** The candidate page's steps before the start (the "step" action). */
const PORTAL_STEPS = ["welcome", "consent", "device", "ready", "help"];

/** The interview room's requests (GrowthValley's /room, /room/answer, /room/mcq/*): each checks for a break first (checkResume). */
const ROOM_ACTIONS = ["state", "answer", "test_start", "test_choice", "test_submit"];
/** Requests refused with GrowthValley's 429 when every start is used (the page shows "Interview paused"). */
const NEEDS_A_START = [...ROOM_ACTIONS, "start", "segment"];

const state = async (i: InterviewRecord) => json({ ok: true, state: await portalState(i) });

export async function POST(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (!sameSite(request.headers)) return fail("Please open the interview from its link.", 403);
  if (!hasDatabaseUrl()) return fail("The interview service is unavailable right now.", 503);
  await ensureIntegrationKeys();
  if (limited(`${token}:${clientIp(request.headers)}`)) return fail("Too many requests. Please wait a moment.", 429);

  let i: Awaited<ReturnType<typeof interviewForToken>>;
  try {
    i = await interviewForToken(token);
  } catch {
    return fail("The interview service is unavailable right now. Please try again in a minute.", 503);
  }
  if (!i) return fail("This interview link is not valid. Please use the latest link from your email.", 404);
  const now = new Date();
  const onDevice = await deviceOk(i);

  // Recording chunks: raw bytes, details in the query string.
  if (action === "recording") return recording(request, i, onDevice);

  // Hard time limit (settings, from the first question): past it, the interview ends with what was answered (also with nothing).
  if (pastTimeLimit(i, now) && action !== "flag") i = await finishForTime(i);
  // GrowthValley's checkResume on every room request: back after a break of more than 15 minutes
  // uses one of the starts allowed (also when nothing new was answered).
  if (onDevice && ROOM_ACTIONS.includes(action)) i = (await checkResume(i, now)).i;
  const phase = phaseOf(i, now, onDevice);
  // No starts left: HR is told once (alertNoStartsLeft records it), as on GrowthValley.
  if (phase === "resume_limit") after(() => alertNoStartsLeft(i).catch(() => {}));
  // With no start left, the room and "start" are refused (429, GrowthValley's text); the new state goes along so the page shows "Interview paused".
  if (phase === "resume_limit" && NEEDS_A_START.includes(action)) return fail(NO_STARTS_LEFT_TEXT, 429, { state: await portalState(i), startsUsed: true });

  const b = await body(request);
  const by = { interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, by: "candidate" } as const;

  switch (action) {
    case "state":
      // Waiting for the questions: (re)start preparing them, after this answer goes out.
      if (phase === "preparing" && planDue(i, now.getTime())) after(() => preparePlanInBackground(i.id));
      // Still here (the room asks every few minutes while the page is visible): a long answer is not a break.
      if (i.status === "in_progress" && onDevice) after(() => stillHere(i.id, now));
      return state(i);

    case "consent": {
      if (phase !== "welcome") return state(i);
      const given = new Set((Array.isArray(b.items) ? b.items : []).filter((x): x is ConsentItem => typeof x === "string" && x in CONSENT_ITEMS));
      const needed = requiredConsent(i);
      if (!needed.every((k) => given.has(k))) return fail("Please tick every item to continue, or choose \"I need another way to take this interview\".");
      const updated = await updateInterview(i.id, {
        $set: { consent: { at: now, ip: clientIp(request.headers), userAgent: (request.headers.get("user-agent") ?? "").slice(0, 300), items: needed, version: CONSENT_VERSION } },
      });
      await audit({ ...by, action: "consent_given", detail: needed.join(", ") });
      return state(updated ?? i);
    }

    case "step": {
      // Where the page is before the interview starts, and the last problem noted there (QA #27:
      // links opened, nobody started): HR sees it on the interview page. Only before the start.
      if (i.startedAt || !["scheduled", "interrupted", "accommodation"].includes(i.status)) return json({ ok: true });
      const step = String(b.step ?? "");
      if (!PORTAL_STEPS.includes(step)) return fail("Unknown step.");
      const note = String(b.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      // A new note replaces the old one; moving on to another step without one clears it.
      const same = i.portalStep?.step === step;
      if (same && (!note || note === i.portalStep?.note)) return json({ ok: true });
      await updateInterview(i.id, { $set: { portalStep: { step, at: now, ...(note ? { note } : same && i.portalStep?.note ? { note: i.portalStep.note } : {}) } } }).catch(() => null);
      if (note) await audit({ ...by, action: "portal_problem", detail: `${step}: ${note}` }).catch(() => {});
      return json({ ok: true });
    }

    case "device_check": {
      // The result of the camera / microphone / speech check in the browser (start needs a passed one for video).
      if (phase !== "welcome") return state(i);
      const camera = b.camera === true;
      const microphone = b.microphone === true;
      const check = { at: now, camera, microphone, speech: b.speech === true, browser: String(b.browser ?? "").slice(0, 40), ...(b.error ? { error: String(b.error).slice(0, 300) } : {}) };
      const updated = await updateInterview(i.id, { $set: { deviceCheck: check } });
      await audit({ ...by, action: "device_check", detail: camera && microphone ? `Camera and microphone OK${check.speech ? "" : " · no speech recognition (typed answers)"}` : `Failed: ${check.error || "camera or microphone not available"}` });
      return state(updated ?? i);
    }

    case "accommodation": {
      if (!["welcome", "too_early"].includes(phase) || i.answers.length) return fail("Please contact HR by email for help with this interview.");
      const note = String(b.reason ?? b.note ?? "").trim().slice(0, ACCOMMODATION_NOTE_MAX);
      if (note.length < 5) return fail("Please tell us in a few words what would help you.");
      const updated = await updateInterview(i.id, { $set: { status: "accommodation", accommodation: { requestedAt: now, note } } }, { status: { $in: ["scheduled", "interrupted"] } });
      await audit({ ...by, action: "accommodation_requested", detail: note });
      // Tell HR straight away (best effort; logged in Email logs as an HR notice, GrowthValley's subject).
      after(async () => {
        try {
          await alertAccommodation(updated ?? i, note);
        } catch (e) {
          console.error("[ai-interview] accommodation email failed:", e instanceof Error ? e.message : e);
        }
      });
      return state(updated ?? i);
    }

    case "accommodation_cancel": {
      // "I can use a camera and microphone after all": the request is taken back and the candidate continues as planned.
      if (i.status !== "accommodation" || i.accommodation?.resolvedAt) return state(i);
      const updated = await updateInterview(
        i.id,
        { $set: { status: i.answers.length ? "interrupted" : "scheduled", "accommodation.resolvedAt": now, "accommodation.resolution": "The candidate continued with camera and microphone after all." } },
        { status: "accommodation" }
      );
      await audit({ ...by, action: "accommodation_withdrawn" });
      return state(updated ?? i);
    }

    case "withdraw": {
      const done = await withdrawConsent(i, String(b.reason ?? ""));
      if (!done) return fail(i.withdrawnAt ? "You have already withdrawn your consent." : "The interview changed just now. Please reload the page and try again.", 409);
      return state(done);
    }

    case "start": {
      if (phase === "other_device") return fail("This interview was started in another browser. Please continue there, or ask HR to unlock it.", 409);
      if (phase !== "welcome") return state(i);
      // The saved consent must cover what this mode records (HR may have switched written → video since).
      if (!consentCovers(i)) return fail("Please accept the recording and privacy notice first.");
      if (i.mode === "video" && !(i.deviceCheck?.camera && i.deviceCheck?.microphone)) {
        return fail("Your camera and microphone must work before the interview can start. Run the device check again.");
      }
      const current = i;
      const resuming = current.status === "interrupted";
      // GrowthValley's startSession: a quick reload or a short drop continues for free; coming back
      // after a break of more than 15 minutes uses one of the starts allowed, also when nothing new was answered.
      const counted = resumeCounts(current, now.getTime());
      const set: Record<string, unknown> = { status: "in_progress", lastActivityAt: now };
      if (!current.startedAt) set.startedAt = now;
      if (!current.device) set.device = { keyHash: await bindDevice(current, token), boundAt: now };
      else await refreshDeviceCookie(current, token);
      const updated = await updateInterview(
        current.id,
        { $set: set, $inc: { "recording.segments": 1, ...(counted ? { resumes: 1 } : {}) }, ...(resuming ? { $push: { flags: { kind: "resumed", at: now } } } : {}) },
        { status: { $in: ["scheduled", "interrupted"] } }
      );
      if (!updated) return state((await getInterview(i.id)) ?? i);
      // GrowthValley's history notes for a start, a counted new start and a free one.
      const last = current.lastActivityAt ?? current.startedAt;
      const of = `${startsUsedOf(updated)} of ${startsAllowedOf(updated.config)}`;
      const note = !resuming && !current.startedAt
        ? `Attempt ${of}${updated.mode === "text" ? " · text-only" : ""}`
        : counted
          ? `Back after ${last ? Math.round((now.getTime() - last.getTime()) / 60_000) : "?"} minutes away · attempt ${of}`
          : "Candidate opened the interview again";
      await audit({ ...by, action: resuming ? "resumed" : "started", detail: `${note} · segment ${updated.recording.segments - 1}` });
      // The questions are written while the page shows "Preparing your interview…" (it polls).
      if (!updated.questions.length) after(() => preparePlanInBackground(updated.id));
      return json({ ok: true, state: await portalState(updated), segment: updated.recording.segments - 1 });
    }

    case "segment": {
      // The camera was turned back on mid-interview: the recording continues in a new part.
      if (i.status !== "in_progress" || !onDevice || i.mode !== "video") return fail("The interview is not running in this browser.", 409);
      if (i.recording.segments >= SEGMENT_MAX) return fail("The recording has too many parts.", 409);
      const updated = await updateInterview(i.id, { $inc: { "recording.segments": 1 }, $set: { lastActivityAt: now } }, { status: "in_progress" });
      if (!updated) return state(i);
      await audit({ ...by, action: "recording_segment", detail: `segment ${updated.recording.segments - 1} (camera turned back on)` });
      return json({ ok: true, state: await portalState(updated), segment: updated.recording.segments - 1 });
    }

    case "answer": {
      if (phase !== "interview") return state(i);
      const text = String(b.text ?? "").slice(0, ANSWER_MAX);
      const skipped = b.skipped === true;
      if (!skipped && !text.trim()) return fail("Please answer, or choose \"Skip question\".");
      const startedAt = new Date(String(b.startedAt ?? ""));
      const offsetMs = Number(b.offsetMs);
      const answered = await submitAnswer(i, {
        questionId: String(b.questionId ?? ""),
        text,
        source: isAnswerSource(b.source) ? b.source : "typed",
        spoken: typeof b.spoken === "string" ? b.spoken.slice(0, ANSWER_MAX) : "",
        skipped,
        startedAt: Number.isNaN(startedAt.getTime()) || startedAt > now ? now : startedAt,
        ...(Number.isFinite(offsetMs) && offsetMs >= 0 ? { offsetMs: Math.round(offsetMs) } : {}),
        // The part being recorded now: the server counts the parts (one per start or resume).
        ...(i.recording.segments > 0 ? { segment: i.recording.segments - 1 } : {}),
      });
      // The last answer: the interview is completed at once (no separate "Submit").
      return state(await completeIfDone(answered));
    }

    case "test_start":
      if (phase !== "test") return state(i);
      return state(await startTest(i));

    case "test_choice": {
      // One click of the test, saved straight away (the page retries on a network error).
      if (phase !== "test") return fail("The multiple-choice test is over.", 409, { state: await portalState(i) });
      const r = await saveTestChoice(i, String(b.questionId ?? ""), Number(b.choice));
      if (r === "closed") return fail("The multiple-choice test is over.", 409);
      if (r === "unknown") return fail("Unknown question. Reload the page to continue.", 400);
      return json({ ok: true, serverNow: now.toISOString() });
    }

    case "test_submit": {
      if (phase !== "test") return state(i);
      const raw = (b.answers && typeof b.answers === "object" ? b.answers : {}) as Record<string, unknown>;
      const chosen: Record<string, number | null> = {};
      for (const [k, v] of Object.entries(raw).slice(0, 50)) chosen[k] = typeof v === "number" ? v : null;
      const scored = await submitTest(i, chosen, b.auto === true);
      // The test is the last part: the interview is completed with it.
      return state(await completeIfDone(scored));
    }

    case "finish": {
      // Fallback: everything is answered but the interview was not completed yet (an earlier request failed).
      if (phase !== "finish") return state(i);
      const done = await completeInterview(i);
      return state(done ?? (await getInterview(i.id)) ?? i);
    }

    case "flag": {
      // Warnings for HR. Ones the page sends while the interview is closing (the face check's last
      // report) arrive just after completion: kept for 2 minutes after it. At most 300.
      const late = i.status === "completed" && i.completedAt && now.getTime() - i.completedAt.getTime() < FLAG_LATE_MS;
      if ((i.status !== "in_progress" && !late) || !onDevice || !CLIENT_FLAG_KINDS.includes(b.kind as CheatFlagKind)) return json({ ok: true });
      if (i.flags.length >= FLAGS_MAX) return json({ ok: true });
      const sec = Number(b.durationSec);
      const flag = {
        kind: b.kind as CheatFlagKind,
        at: now,
        ...(Number.isFinite(sec) && sec >= 0 ? { durationSec: Math.min(86400, Math.round(sec * 10) / 10) } : {}),
        ...(b.note || b.detail ? { detail: String(b.note ?? b.detail).slice(0, 200) } : {}),
      };
      await updateInterview(i.id, { $push: { flags: flag } }, { status: i.status, [`flags.${FLAGS_MAX - 1}`]: { $exists: false } });
      return json({ ok: true });
    }

    case "reschedule": {
      // The candidate picks another time (when HR's settings allow it).
      try {
        const { candidateReschedule } = await import("@/lib/ai-interview/hr-tools");
        const { link } = await candidateReschedule(i, new Date(String(b.startsAt ?? "")), now);
        // Stay on this address: the new link's path, on the host the page is on.
        return json({ ok: true, link: new URL(link).pathname });
      } catch (e) {
        // Only the reasons written for the candidate are shown; anything else (database, mail…) stays in the server log.
        const { RescheduleError } = await import("@/lib/ai-interview/hr-tools");
        if (e instanceof RescheduleError) return fail(e.message, 400);
        console.error("[ai-interview] candidate reschedule failed:", e instanceof Error ? e.message : e);
        return fail("The time could not be changed right now. Please try again, or reply to your invitation email.", 503);
      }
    }

    case "extend": {
      // "I need more time": the deadline moves once by the interview's selfExtendDays (HR is emailed).
      try {
        const { extendSelf } = await import("@/lib/ai-interview/self-extend");
        const updated = await extendSelf(i);
        return json({ ok: true, message: `Your deadline has been extended by ${selfExtendDaysOf(i.config)} day(s).`, state: await portalState(updated) });
      } catch (e) {
        const { SelfExtendError } = await import("@/lib/ai-interview/self-extend");
        if (e instanceof SelfExtendError) return fail(e.message, 409);
        console.error("[ai-interview] self-extension failed:", e instanceof Error ? e.message : e);
        return fail("Extending the deadline is not available right now. Please reply to your invitation email if you need more time.", 503);
      }
    }

    case "speech_token": {
      // Deepgram live speech-to-text for one answer (or the practice question,
      // once consent is given): a 60-second token, only for this browser (the API key stays here).
      // A closed interview: GrowthValley's CLOSED_TEXT (410).
      if (i.withdrawnAt || !["scheduled", "in_progress", "interrupted", "accommodation"].includes(i.status)) return fail(closedText(i), 410);
      if (!onDevice || i.status === "accommodation") return fail("The interview is not open in this browser.", 409);
      if (!consentCovers(i)) return fail("Please accept the consent first.", 409);
      if (i.mode !== "video") return fail("This interview is written.", 409);
      try {
        return json({ ok: true, speech: await speechSession(i.config.language) });
      } catch (e) {
        if (e instanceof SpeechError) {
          if (e.status !== 404) console.error("[ai-interview] Deepgram:", e.message);
          // The candidate's page falls back to the browser's recognition; never show them the key problem.
          return fail(e.status === 404 ? "Speech-to-text by Deepgram is not set up." : "Speech-to-text is unavailable right now.", e.status);
        }
        throw e;
      }
    }

    case "interrupt": {
      // Sent by the page when it closes mid-interview; the candidate can resume within the window.
      if (i.status === "in_progress" && onDevice) {
        await updateInterview(i.id, { $set: { status: "interrupted" } }, { status: "in_progress" });
        await audit({ ...by, action: "interrupted", detail: String(b.reason ?? "page closed").slice(0, 100) });
      }
      return json({ ok: true });
    }

    default:
      return fail("Unknown action.", 404);
  }
}

/** Stores one encrypted recording chunk. Accepted while the interview runs and for a few hours after it ends. */
async function recording(request: Request, i: InterviewRecord, onDevice: boolean): Promise<Response> {
  if (i.mode !== "video" || !i.config.recordVideo) return fail("This interview is not recorded.", 409);
  // HR deleted the recording (a data request): nothing more is stored.
  if (i.recording.deletedAt) return fail("This interview is no longer recorded.", 410);
  if (!onDevice || !i.device) return fail("This interview was started in another browser.", 409);
  const lateOk = i.status === "completed" && i.completedAt && Date.now() - i.completedAt.getTime() < LATE_CHUNK_MS;
  if (!["in_progress", "interrupted"].includes(i.status) && !lateOk) return fail("The interview is not running.", 409);
  const url = new URL(request.url);
  const segment = Number(url.searchParams.get("segment"));
  const seq = Number(url.searchParams.get("seq"));
  if (!Number.isInteger(segment) || segment < 0 || segment >= Math.min(SEGMENT_MAX, i.recording.segments) || !Number.isInteger(seq) || seq < 0 || seq > SEQ_MAX) {
    return fail("Invalid chunk.", 400);
  }
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(declared) || declared <= 0 || declared > CHUNK_MAX_BYTES) return fail("Chunk too large.", 413);
  const mime = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^(video|audio)\/(webm|mp4)$/.test(mime)) return fail("Unsupported recording format.", 415);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length || bytes.length > CHUNK_MAX_BYTES) return fail("Chunk too large.", 413);
  if ((await recordedBytes(i.id)) + bytes.length > INTERVIEW_MAX_BYTES) return fail("The recording is too large.", 413);
  try {
    const fresh = await saveChunk(i.id, segment, seq, bytes, mime);
    if (fresh) await updateInterview(i.id, { $inc: { "recording.chunks": 1, "recording.bytes": bytes.length }, $set: { "recording.lastChunkAt": new Date() } });
    // The recording running means the candidate is still in the interview (GrowthValley's chunk upload).
    if (i.status === "in_progress") await stillHere(i.id, new Date());
    return json({ ok: true });
  } catch (e) {
    console.error("[ai-interview] chunk save failed:", e instanceof Error ? e.message : e);
    return fail("Could not save the recording. Retrying…", 503);
  }
}
