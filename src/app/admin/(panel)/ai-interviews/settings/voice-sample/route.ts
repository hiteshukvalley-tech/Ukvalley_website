import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { getAiSettings } from "@/lib/ai-interview/settings-store";
import { SpeechError, VOICE_NAME, synthesize } from "@/lib/ai-interview/speech";
import { makeLimiter } from "@/lib/ai-interview/rate-limit";

export const dynamic = "force-dynamic";

// 20 samples an hour per HR user (each is a paid Deepgram request; repeats are cached).
const limited = makeLimiter(60 * 60_000, 20);

const SAMPLE: Record<string, string> = {
  hi: "नमस्ते! मैं Ukvalley की AI इंटरव्यूअर हूँ। आइए, अपने बारे में थोड़ा बताइए।",
  default: "Hello! I am the AI interviewer for Ukvalley. To start, could you tell me a little about yourself?",
};

/**
 * GET /admin/ai-interviews/settings/voice-sample: a short MP3 in the AI interviewer's voice
 * (Settings → "Hear a sample"). ?model=<Deepgram voice> tries another voice before saving it;
 * ?lang=hi the Hindi voice. Without them: the voice in use for the interview language.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  if (limited(session.email)) return new Response("Too many samples this hour.", { status: 429 });
  await ensureIntegrationKeys();
  const { settings } = await getAiSettings();
  const url = new URL(request.url);
  const asked = url.searchParams.get("lang");
  const lang = asked === "hi" || (!asked && (settings.language.toLowerCase().startsWith("hi-") || settings.language === "hi")) ? "hi" : "default";
  const model = String(url.searchParams.get("model") ?? "").trim();
  if (model && (!VOICE_NAME.test(model) || model === "off")) return new Response("Not a Deepgram voice name.", { status: 400 });
  try {
    const audio = await synthesize(SAMPLE[lang], lang === "hi" ? "hi-IN" : "en-IN", `sample:${lang}`, { choice: settings, ...(model ? { model } : {}) });
    return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store" } });
  } catch (e) {
    const status = e instanceof SpeechError ? e.status : 502;
    return new Response(e instanceof Error ? e.message : "The sample could not be made.", { status: status === 404 ? 404 : 502 });
  }
}
