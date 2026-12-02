import "server-only";
import { integrationKey } from "@/lib/integration-keys";
import { languageOf } from "./types";

// Speech-to-text for the candidate's spoken answers with Deepgram (live
// streaming, as on GrowthValley). The candidate's browser streams the
// microphone straight to Deepgram over a WebSocket and gets the words back
// while still speaking, then the final text of each phrase. The API key never
// leaves this server: the browser gets a short-lived token (POST
// /v1/auth/grant, 60 s; it only has to be valid when the connection opens).
// Key: Admin → API keys → Speech-to-text (Deepgram), else DEEPGRAM_API_KEY in
// .env. Without a key the interview page uses the browser's own speech
// recognition (Chrome / Edge).

// Only for automated tests (a local fake Deepgram).
const DEEPGRAM_API = () => process.env.DEEPGRAM_API_URL || "https://api.deepgram.com";
const DEEPGRAM_LISTEN = () => process.env.DEEPGRAM_LISTEN_URL || "wss://api.deepgram.com/v1/listen";
export const TOKEN_TTL_SECONDS = 60;

export type SpeechProvider = "deepgram" | "browser";

/** "deepgram" when a Deepgram key is set up, else "browser". */
export const speechProvider = (): SpeechProvider => (integrationKey("DEEPGRAM_API_KEY") ? "deepgram" : "browser");

/** Deepgram's language for the interview's language (a BCP-47 tag such as en-IN), unless one is fixed in API keys. */
export function deepgramLanguage(interviewLanguage: string): string {
  const fixed = integrationKey("DEEPGRAM_LANGUAGE");
  if (fixed && fixed !== "auto") return fixed;
  const tag = interviewLanguage.trim();
  if (languageOf(tag) === "hinglish") return "multi";
  if (/^hi\b/i.test(tag)) return "hi";
  if (/^en-IN$/i.test(tag)) return "en-IN";
  if (/^en\b/i.test(tag)) return tag;
  return tag.split("-")[0] || "en";
}

/**
 * The WebSocket address the browser connects to (the browser adds encoding
 * and sample_rate). interim_results: words while speaking; endpointing: a
 * phrase is final after 300 ms of silence (100 ms for mixed languages).
 */
export function listenUrl(interviewLanguage: string): string {
  const language = deepgramLanguage(interviewLanguage);
  const params = new URLSearchParams({
    model: integrationKey("DEEPGRAM_MODEL") || "nova-3",
    language,
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    endpointing: language === "multi" ? "100" : "300",
  });
  return `${DEEPGRAM_LISTEN()}?${params}`;
}

/** An error with an HTTP status for the interview API. */
export class SpeechError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function refused(status: number, json: Record<string, unknown>): string {
  const why = String(json.err_msg ?? json.message ?? json.reason ?? `status ${status}`);
  if (status === 401) return `Deepgram refused the API key (${why}). Check it in API keys → Speech-to-text.`;
  if (status === 403) return `The Deepgram key may not create temporary tokens (${why}). Use a key with the Member role or higher.`;
  if (status === 402) return `The Deepgram account has no credit left (${why}).`;
  return `Deepgram answered: ${why}`;
}

/** A short-lived Deepgram access token for one listening session. Throws SpeechError. */
export async function grantToken(apiKey = integrationKey("DEEPGRAM_API_KEY")): Promise<{ accessToken: string; expiresIn: number }> {
  if (!apiKey) throw new SpeechError(404, "Speech-to-text (Deepgram) is not set up.");
  let res: Response;
  try {
    res = await fetch(`${DEEPGRAM_API()}/v1/auth/grant`, {
      method: "POST",
      headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: TOKEN_TTL_SECONDS }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch {
    throw new SpeechError(502, "Could not reach Deepgram (api.deepgram.com). Check the server's internet connection.");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== "string") throw new SpeechError(502, refused(res.status, json));
  return { accessToken: json.access_token, expiresIn: Number(json.expires_in) || TOKEN_TTL_SECONDS };
}

/** What the candidate's browser needs to open one listening session. */
export async function speechSession(interviewLanguage: string): Promise<{ provider: "deepgram"; accessToken: string; url: string }> {
  const { accessToken } = await grantToken();
  return { provider: "deepgram", accessToken, url: listenUrl(interviewLanguage) };
}

// --- the AI interviewer's voice (text-to-speech, as on GrowthValley) -------------------------------
// The question is turned into speech here (Deepgram Aura, POST /v1/speak), so
// the candidate's browser can play it AND mix it into the recording (a browser
// cannot record its own built-in voice). Without a Deepgram key, with the voice
// "off", or for Hindi without a Hindi voice, the browser's voice is used and
// the recording holds only the candidate.
//   DEEPGRAM_VOICE_MODEL     default aura-2-thalia-en; "off" turns the AI voice off
//   DEEPGRAM_VOICE_MODEL_HI  a Hindi voice (none by default: the browser speaks Hindi)

export const MAX_VOICE_CHARS = 1900; // Deepgram accepts up to 2000 characters per request

// A key Deepgram refused (not valid, no credit) is remembered for a while, so
// candidates get the browser's voice at once instead of waiting for a failure per question.
const REFUSED_FOR_MS = 10 * 60_000;
let refusedVoice: { key: string; at: number } | null = null;
const voiceRefused = (key: string) => !!refusedVoice && refusedVoice.key === key.slice(-8) && Date.now() - refusedVoice.at < REFUSED_FOR_MS;

/** The voices chosen in AI interview settings ("" = the server's variable, then the built-in default). */
export type VoiceChoice = { voiceModel?: string; voiceModelHi?: string };

/** A Deepgram voice name as Settings accepts it (aura-2-thalia-en…), or "off" for English. */
export const VOICE_NAME = /^[a-z0-9][a-z0-9.-]{0,59}$/;

/**
 * The Deepgram voice for this interview language, or null (the browser's voice is used). Order:
 * the voice chosen in AI interview settings, then DEEPGRAM_VOICE_MODEL(_HI) (API keys / .env),
 * then aura-2-thalia-en for English and Hinglish (none for Hindi).
 */
export function voiceModelFor(interviewLanguage: string, choice: VoiceChoice = {}): string | null {
  const key = integrationKey("DEEPGRAM_API_KEY");
  if (!key || voiceRefused(key)) return null;
  const pick = (v: string | undefined) => (v && VOICE_NAME.test(v.trim()) ? v.trim() : "");
  if (languageOf(interviewLanguage) === "hi") {
    const hi = pick(choice.voiceModelHi) || integrationKey("DEEPGRAM_VOICE_MODEL_HI") || "";
    return hi && hi !== "off" ? hi : null;
  }
  const m = pick(choice.voiceModel) || integrationKey("DEEPGRAM_VOICE_MODEL") || "aura-2-thalia-en";
  return m === "off" ? null : m;
}

/** "server" when the questions can be spoken by Deepgram for this language, else "browser". */
export const voiceProvider = (interviewLanguage: string, choice: VoiceChoice = {}): "server" | "browser" => (voiceModelFor(interviewLanguage, choice) ? "server" : "browser");


/**
 * The question as it should be SPOKEN: markdown, bullets and symbols are
 * removed or said as words, list lines become sentences, and the text ends
 * with a full stop so the voice finishes naturally (GrowthValley speechText).
 */
export function speechText(text: string): string {
  let t = String(text || "");
  t = t.replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1");
  t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "the link");
  t = t.replace(/^\s{0,3}#{1,6}\s*/gm, "").replace(/(\*\*|__|\*|_|~~)(\S[^*_~]*?)\1/g, "$2");
  t = t.replace(/^\s*(?:[-*•▪◦]|\d{1,2}[.)]|[a-z][.)])\s+(.+)$/gim, (_, line: string) => {
    const l = line.trim().replace(/[;:,]\s*$/, "");
    return `${l.charAt(0).toUpperCase()}${l.slice(1)}${/[.?!]$/.test(l) ? "" : "."}`;
  });
  const words: [RegExp, string][] = [
    [/\be\.g\.,?/gi, "for example,"],
    [/\bi\.e\.,?/gi, "that is,"],
    [/\betc\.?/gi, "and so on"],
    [/\bvs\.?(?=\s)/gi, "versus"],
    [/\bapprox\.?(?=\s)/gi, "about"],
    [/\s&\s/g, " and "],
    [/(\d)\s*%/g, "$1 percent"],
    [/₹\s?(\d[\d,]*(?:\.\d+)?)/g, "$1 rupees"],
    [/\b(\w+)\/(\w+)\b/g, "$1 or $2"],
    [/\s*->\s*|\s*→\s*/g, " to "],
    [/\s*\+\s*(?=\w)/g, " plus "],
  ];
  for (const [re, to] of words) t = t.replace(re, to);
  t = t.replace(/[*#_~^|<>{}[\]\\]/g, " ");
  t = t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "");
  t = t.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").replace(/\s+([,.;:?!])/g, "$1").trim();
  if (t && !/[.?!]$/.test(t)) t += ".";
  return t;
}

// A few recent clips kept in memory: "Hear again" and a reload don't pay for the same audio twice.
const voiceCache = new Map<string, Buffer>();
const VOICE_CACHE_MAX = 60;

/** MP3 audio of `text` for this interview language. Throws SpeechError (404 = use the browser's voice). */
export async function synthesize(text: string, interviewLanguage: string, cacheKey?: string, opts: { choice?: VoiceChoice; model?: string } = {}): Promise<Buffer> {
  // opts.model: a voice to try (the Settings sample), whenever a working Deepgram key is set up.
  const apiKey = integrationKey("DEEPGRAM_API_KEY");
  const trying = opts.model && VOICE_NAME.test(opts.model) && opts.model !== "off" && apiKey && !voiceRefused(apiKey) ? opts.model : null;
  const model = trying || voiceModelFor(interviewLanguage, opts.choice);
  if (!model || !apiKey) throw new SpeechError(404, "The AI voice is not set up: the browser's voice is used.");
  const clipped = speechText(text).slice(0, MAX_VOICE_CHARS);
  if (!clipped) throw new SpeechError(400, "Nothing to say.");
  const key = cacheKey ? `${cacheKey}:${model}:${clipped.length}` : null;
  const hit = key ? voiceCache.get(key) : undefined;
  if (hit) return hit;
  let res: Response;
  try {
    res = await fetch(`${DEEPGRAM_API()}/v1/speak?${new URLSearchParams({ model, encoding: "mp3" })}`, {
      method: "POST",
      headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: clipped }),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    throw new SpeechError(502, "Could not reach Deepgram for the AI voice.");
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if ([401, 402, 403].includes(res.status)) refusedVoice = { key: apiKey.slice(-8), at: Date.now() };
    throw new SpeechError(502, `AI voice: ${refused(res.status, json)}`);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (key) {
    voiceCache.set(key, audio);
    if (voiceCache.size > VOICE_CACHE_MAX) voiceCache.delete(voiceCache.keys().next().value!);
  }
  return audio;
}

/** API keys → Test: the key works and may create the temporary tokens the interview needs. */
export async function checkDeepgram(): Promise<string> {
  await grantToken();
  return `Deepgram works: the key is valid and can start live speech-to-text (model ${integrationKey("DEEPGRAM_MODEL") || "nova-3"}).`;
}
