import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { mainNumberOf } from "@/lib/ai-interview/lifecycle";
import { deviceOk, interviewForToken } from "@/lib/ai-interview/portal";
import { spokenTurnText } from "@/lib/ai-interview/rules";
import { getAiSettings } from "@/lib/ai-interview/settings-store";
import { SpeechError, synthesize } from "@/lib/ai-interview/speech";
import { makeLimiter } from "@/lib/ai-interview/rate-limit";
import { clientIp } from "@/lib/client-ip";

// The AI interviewer's voice for one question: GET /interview/<token>/voice/<index>
// (MP3 from Deepgram, as on GrowthValley). The page plays it and mixes it into
// the recording. Exactly what the room says for that question (the greeting
// before the first one, "Next question." before later ones). Only questions
// already asked (answered, or the current one) can be spoken, so this can
// never read out anything else. Any failure: the page uses the browser's voice.

export const dynamic = "force-dynamic";

// Each request may be a paid text-to-speech call: at most 60 in 10 minutes per link and address
// (an interview speaks about 10–30 turns; replays after a reload stay well inside this).
const limited = makeLimiter(10 * 60_000, 60);

const fail = (status: number, message: string) =>
  new Response(JSON.stringify({ ok: false, message }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function GET(request: Request, { params }: { params: Promise<{ token: string; index: string }> }) {
  const { token, index: raw } = await params;
  if (!hasDatabaseUrl()) return fail(503, "Unavailable.");
  // 429: the page falls back to the browser's own voice, as for any other failure.
  if (limited(`${token.slice(0, 64)}:${clientIp(request.headers)}`)) return fail(429, "Too many requests.");
  await ensureIntegrationKeys();
  const index = Number(raw);
  if (!Number.isInteger(index) || index < 0 || index > 200) return fail(404, "Not found.");
  let i: Awaited<ReturnType<typeof interviewForToken>>;
  try {
    i = await interviewForToken(token);
  } catch {
    return fail(503, "Unavailable.");
  }
  if (!i || i.status !== "in_progress" || i.mode !== "video" || !(await deviceOk(i))) return fail(404, "The AI voice is not available.");
  const q = i.questions[index];
  // Asked so far: every answered question plus the current (first unanswered) one.
  const answered = new Set(i.answers.map((a) => a.questionId));
  const firstOpen = i.questions.findIndex((x) => !answered.has(x.id));
  if (!q || (firstOpen >= 0 && index > firstOpen)) return fail(404, "This question has not been asked yet.");
  try {
    const text = spokenTurnText(i.greeting, index, mainNumberOf(i.questions, q.id), Boolean(q.followUpOf), q.text);
    const { settings } = await getAiSettings();
    const audio = await synthesize(text, i.config.language, `${i.id}:${q.id}`, { choice: settings });
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store", "Content-Length": String(audio.length) } });
  } catch (e) {
    if (e instanceof SpeechError) {
      if (e.status !== 404) console.error("[ai-interview] AI voice:", e.message);
      return fail(e.status === 404 ? 404 : 502, "The AI voice is not available right now.");
    }
    throw e;
  }
}
