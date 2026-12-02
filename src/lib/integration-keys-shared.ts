// API keys and integration settings an admin can enter in Site settings →
// API keys (instead of the server's .env file). Client-safe: the form and the
// server both read these definitions. Values never come to the browser:
// secrets are shown only as their last four characters.
//
// A value saved in the admin wins over the same name in .env; removing it
// there falls back to .env (or the built-in default). These cannot move to
// the admin, because they are needed before the database can be read or are
// fixed when the site is built: MONGODB_URI, MONGODB_DB, AUTH_SECRET,
// ADMIN_EMAIL, ADMIN_PASSWORD, SITE_URL, API_URL and every NEXT_PUBLIC_* value.
// The company mail server (SMTP) is a service of its own in Connected services (sets, as on GrowthValley).

export type KeyGroup = "claude" | "speech" | "links" | "google" | "whatsapp" | "recordings" | "r2" | "smtp";

export type KeyDef = {
  name: string;
  label: string;
  group: KeyGroup;
  /** secret: never shown again after saving, only its last 4 characters */
  secret: boolean;
  hint: string;
  /** used when neither the admin nor .env sets it */
  defaultValue?: string;
  /** a fixed set of values (a dropdown) */
  options?: { value: string; label: string }[];
  placeholder?: string;
  /** returns an error message, or null when the value is fine */
  check: (v: string) => string | null;
};

export const KEY_GROUPS: { key: KeyGroup; title: string; description: string }[] = [
  { key: "claude", title: "Claude (AI interviewer)", description: "Writes the interview questions and follow-ups, and evaluates the answers. Get a key at console.anthropic.com → API keys." },
  { key: "speech", title: "Speech-to-text (Deepgram)", description: "Turns the candidate's spoken answers into text, live, in any browser. Get a key at console.deepgram.com → API keys (Member role or higher). Without a key, the browser's own speech recognition is used (Chrome and Edge only)." },
  { key: "google", title: "Google Calendar", description: "An OAuth web client from Google Cloud Console with the Calendar API turned on. After saving, connect the calendar in AI interviews → Settings. Changing the client ID disconnects the current calendar." },
  { key: "whatsapp", title: "WhatsApp Business (Meta Cloud API)", description: "From Meta for Developers → your app → WhatsApp → API setup. Message templates must be approved in WhatsApp Manager." },
  { key: "recordings", title: "Interview recordings", description: "Where recordings are kept. Every recording is encrypted before it is stored, in MongoDB or a private S3 bucket." },
  { key: "r2", title: "Cloudflare R2 (S3-compatible storage)", description: "A private Cloudflare R2 bucket (or any S3-compatible store) for résumés and AI interview recordings. Choose it in Settings → File storage." },
  { key: "links", title: "Interview links", description: "The address candidates open their interview on." },
  { key: "smtp", title: "Company email (SMTP)", description: "The company mailbox that sends every automatic email." },
];

const noSpaces = (label: string, min = 8, max = 500) => (v: string) =>
  /\s/.test(v) ? `${label} can't contain spaces.` : v.length < min ? `${label} looks too short.` : v.length > max ? `${label} is too long.` : null;

export const KEY_DEFS: KeyDef[] = [
  {
    name: "ANTHROPIC_API_KEY", label: "Anthropic API key", group: "claude", secret: true, placeholder: "sk-ant-…",
    hint: "Required for real AI interviews.",
    check: (v) => noSpaces("The API key", 20, 400)(v),
  },
  {
    name: "AI_INTERVIEW_MODEL", label: "Claude model", group: "claude", secret: false, defaultValue: "claude-opus-5-5", placeholder: "claude-opus-5-5",
    hint: "The model ID. Leave empty for the default (claude-opus-5-5).",
    check: (v) => (/^[a-z0-9][a-z0-9._:-]{2,79}$/i.test(v) ? null : "Use a model ID such as claude-opus-5-5."),
  },
  {
    name: "AI_INTERVIEW_PROVIDER", label: "AI mode", group: "claude", secret: false, defaultValue: "live",
    hint: "Test mode uses fixed questions and fixed scores, without calling Claude. Never use it for real candidates.",
    options: [
      { value: "live", label: "Live: Claude API" },
      { value: "mock", label: "Test mode: fixed questions and scores" },
    ],
    check: (v) => (v === "live" || v === "mock" ? null : "Choose a mode."),
  },
  {
    name: "DEEPGRAM_API_KEY", label: "Deepgram API key", group: "speech", secret: true,
    hint: "Never sent to candidates: their browser gets a 60-second token for each answer.",
    check: noSpaces("The API key", 20, 200),
  },
  {
    name: "DEEPGRAM_MODEL", label: "Model", group: "speech", secret: false, defaultValue: "nova-3", placeholder: "nova-3",
    hint: "Leave empty for nova-3 (the most accurate live model).",
    check: (v) => (/^[a-z0-9][a-z0-9._-]{1,40}$/i.test(v) ? null : "Use a Deepgram model name such as nova-3."),
  },
  {
    name: "DEEPGRAM_LANGUAGE", label: "Language", group: "speech", secret: false, defaultValue: "auto",
    hint: "Auto follows the interview language in AI interviews → Settings (en-IN → Indian English).",
    options: [
      { value: "auto", label: "Auto: the interview language" },
      { value: "en-IN", label: "English (India)" },
      { value: "en", label: "English" },
      { value: "hi", label: "Hindi" },
      { value: "multi", label: "Mixed / Hinglish (multilingual)" },
    ],
    check: (v) => (["auto", "en-IN", "en", "hi", "multi"].includes(v) ? null : "Choose a language."),
  },
  {
    name: "GOOGLE_CLIENT_ID", label: "OAuth client ID", group: "google", secret: false, placeholder: "1234-abc.apps.googleusercontent.com",
    hint: "Ends in .apps.googleusercontent.com.",
    check: (v) => (/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v) ? null : "A Google client ID ends in .apps.googleusercontent.com."),
  },
  {
    name: "GOOGLE_CLIENT_SECRET", label: "OAuth client secret", group: "google", secret: true, placeholder: "GOCSPX-…",
    hint: "Shown next to the client ID in Google Cloud Console → Credentials.",
    check: noSpaces("The client secret", 10, 200),
  },
  {
    name: "WHATSAPP_TOKEN", label: "Access token", group: "whatsapp", secret: true,
    hint: "A permanent token (system user) with whatsapp_business_messaging permission.",
    check: noSpaces("The token", 20, 1000),
  },
  {
    name: "WHATSAPP_PHONE_NUMBER_ID", label: "Phone number ID", group: "whatsapp", secret: false, placeholder: "123456789012345",
    hint: "The number's ID (not the phone number itself).",
    check: (v) => (/^\d{5,30}$/.test(v) ? null : "The phone number ID is digits only."),
  },
  {
    name: "WHATSAPP_APP_SECRET", label: "App secret", group: "whatsapp", secret: true,
    hint: "App settings → Basic. Used to check that delivery receipts really come from Meta.",
    check: noSpaces("The app secret", 16, 200),
  },
  {
    name: "WHATSAPP_VERIFY_TOKEN", label: "Webhook verify token", group: "whatsapp", secret: true,
    hint: "Any long random text; enter the same text in Meta's webhook settings.",
    check: noSpaces("The verify token", 12, 200),
  },
  {
    name: "WHATSAPP_API_VERSION", label: "Graph API version", group: "whatsapp", secret: false, defaultValue: "v21.0", placeholder: "v21.0",
    hint: "Leave empty for v21.0.",
    check: (v) => (/^v\d{1,3}\.\d{1,2}$/.test(v) ? null : "Use a version such as v21.0."),
  },
  {
    name: "RECORDING_STORAGE", label: "Storage", group: "recordings", secret: false, defaultValue: "gridfs",
    hint: "Used until a place is chosen in Settings → File storage (which also offers Cloudflare R2). Recordings already saved stay where they are and keep playing.",
    options: [
      { value: "gridfs", label: "MongoDB (GridFS), default" },
      { value: "s3", label: "Amazon S3 (private bucket)" },
    ],
    check: (v) => (v === "gridfs" || v === "s3" ? null : "Choose where recordings are stored."),
  },
  {
    name: "S3_RECORDINGS_BUCKET", label: "S3 bucket", group: "recordings", secret: false, placeholder: "ukvalley-interview-recordings",
    hint: "A private bucket (Block all public access on).",
    check: (v) => (/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v) ? null : "Use a valid S3 bucket name (lowercase letters, digits, dots and dashes)."),
  },
  {
    name: "AWS_REGION", label: "AWS region", group: "recordings", secret: false, defaultValue: "ap-south-1", placeholder: "ap-south-1",
    hint: "The bucket's region. Leave empty for ap-south-1 (Mumbai).",
    check: (v) => (/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(v) ? null : "Use a region such as ap-south-1."),
  },
  {
    name: "AWS_ACCESS_KEY_ID", label: "AWS access key ID", group: "recordings", secret: true, placeholder: "AKIA…",
    hint: "An IAM user allowed only s3:PutObject, s3:GetObject and s3:DeleteObject on this bucket.",
    check: (v) => (/^[A-Z0-9]{16,128}$/.test(v) ? null : "An access key ID is capital letters and digits."),
  },
  {
    name: "AWS_SECRET_ACCESS_KEY", label: "AWS secret access key", group: "recordings", secret: true,
    hint: "Shown once, when the access key is created.",
    check: noSpaces("The secret access key", 20, 200),
  },
  {
    name: "RECORDING_ENCRYPTION_KEY", label: "Recording encryption key", group: "recordings", secret: true,
    hint: "Optional extra key for encrypting recordings (at least 16 characters). It can only be set or changed while no recordings are stored: a different key could not open the ones already saved. To change the key later, add one in Settings → Recording encryption keys (older recordings keep their own key).",
    check: (v) => (v.length < 16 ? "Use at least 16 characters." : v.length > 200 ? "Use at most 200 characters." : null),
  },
  // Cloudflare R2 (GrowthValley's "Recording storage (Cloudflare R2)"): any S3-compatible store.
  {
    name: "R2_ACCOUNT_ID", label: "Account ID", group: "r2", secret: false, placeholder: "0123456789abcdef0123456789abcdef",
    hint: "Cloudflare dashboard → R2 → Account ID (or leave empty and give the endpoint below).",
    check: (v) => (/^[A-Za-z0-9-]{6,64}$/.test(v) ? null : "Use the account ID exactly (letters, numbers and dashes)."),
  },
  {
    name: "R2_ACCESS_KEY_ID", label: "Access key ID", group: "r2", secret: true,
    hint: "R2 → Manage API tokens → token with Object Read & Write on the bucket.",
    check: noSpaces("The access key ID", 8, 128),
  },
  {
    name: "R2_SECRET_ACCESS_KEY", label: "Secret access key", group: "r2", secret: true,
    hint: "Shown once, when the token is created.",
    check: noSpaces("The secret access key", 16, 256),
  },
  {
    name: "R2_BUCKET", label: "Bucket name", group: "r2", secret: false, placeholder: "ukvalley-files",
    hint: "A private bucket (never public).",
    check: (v) => (/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(v) ? null : "Use the bucket name exactly (lowercase letters, numbers, dots and dashes)."),
  },
  {
    name: "R2_ENDPOINT", label: "Endpoint (optional)", group: "r2", secret: false, placeholder: "https://<account>.r2.cloudflarestorage.com",
    hint: "Only for other S3-compatible stores; R2 needs just the account ID.",
    check: (v) => (/^https?:\/\/[^\s]+$/.test(v) && v.length <= 300 ? null : "Enter a full address starting with https://"),
  },
  {
    name: "R2_REGION", label: "Region (optional)", group: "r2", secret: false, defaultValue: "auto", placeholder: "auto",
    hint: "auto for R2.",
    check: (v) => (/^[a-z0-9-]{2,40}$/.test(v) ? null : "Use a region such as auto."),
  },
  // Company email (SMTP): GrowthValley's "Company email (SMTP)" in Connected services.
  {
    name: "SMTP_HOST", label: "SMTP server", group: "smtp", secret: false, placeholder: "smtp.gmail.com",
    hint: "The mail server's name, e.g. smtp.gmail.com or smtp.zoho.in.",
    check: (v) => (/^(?=.{1,200}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(v) ? null : "A server name such as smtp.gmail.com."),
  },
  {
    name: "SMTP_PORT", label: "Port", group: "smtp", secret: false, defaultValue: "465",
    hint: "465 with SSL/TLS, or 587 with STARTTLS.",
    options: [
      { value: "465", label: "465 (SSL/TLS)" },
      { value: "587", label: "587 (STARTTLS)" },
      { value: "25", label: "25" },
      { value: "2525", label: "2525" },
    ],
    check: (v) => (["465", "587", "25", "2525"].includes(v) ? null : "Use port 465 (SSL/TLS), 587 (STARTTLS), 25 or 2525."),
  },
  {
    name: "SMTP_SECURITY", label: "Security", group: "smtp", secret: false, defaultValue: "auto",
    hint: "Automatic: SSL/TLS on port 465, STARTTLS on the others.",
    options: [
      { value: "auto", label: "Automatic (from the port)" },
      { value: "ssl", label: "SSL/TLS" },
      { value: "starttls", label: "STARTTLS" },
      { value: "none", label: "None (test servers only)" },
    ],
    check: (v) => (["auto", "ssl", "starttls", "none"].includes(v) ? null : "Choose the security."),
  },
  {
    name: "SMTP_USER", label: "User (email address)", group: "smtp", secret: false, placeholder: "hr@ukvalley.com",
    hint: "The mailbox's full email address.",
    check: (v) => (v.length > 200 ? "At most 200 characters." : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "The SMTP user is usually the full email address."),
  },
  {
    name: "SMTP_PASS", label: "Password / app password", group: "smtp", secret: true,
    hint: "For Gmail / Google Workspace: an App password (16 letters), not the normal password.",
    check: (v) => (v.length > 300 ? "At most 300 characters." : null),
  },
  {
    name: "SMTP_FROM_NAME", label: "Sender name (optional)", group: "smtp", secret: false, placeholder: "Ukvalley HR",
    hint: "The name shown to people who get the emails. Empty: the address only.",
    check: (v) => (v.length > 100 ? "At most 100 characters." : null),
  },
  {
    name: "SMTP_FROM_EMAIL", label: "Sender address (optional)", group: "smtp", secret: false, placeholder: "hr@ukvalley.com",
    hint: "Empty: the user address. Gmail only sends from the signed-in address.",
    check: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : "Enter a valid email address, or leave it empty."),
  },
  {
    name: "INTERVIEW_BASE_URL", label: "Interview link address", group: "links", secret: false, placeholder: "https://www.ukvalley.com",
    hint: "Leave empty to use the website's own address.",
    check: (v) => {
      try {
        const u = new URL(v);
        return (u.protocol === "https:" || (u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) && u.pathname === "/" && !u.search
          ? null
          : "Use the site address only, e.g. https://www.ukvalley.com (https, no path).";
      } catch {
        return "Use the site address, e.g. https://www.ukvalley.com.";
      }
    },
  },
];

export const KEY_NAMES = KEY_DEFS.map((d) => d.name);

/**
 * Keys edited in Settings → AI assistant instead of this form (several saved
 * Claude keys, one in use, and the model; see ai-keys.ts).
 */
export const AI_SECTION_KEYS: readonly string[] = ["ANTHROPIC_API_KEY", "AI_INTERVIEW_MODEL"];
export type KeyName = (typeof KEY_DEFS)[number]["name"];
export const keyDef = (name: string) => KEY_DEFS.find((d) => d.name === name);

/** What the admin page shows for one key (never the secret itself). */
export type KeyStatus = {
  name: string;
  /** where the value in use comes from */
  source: "settings" | "env" | "default" | "none";
  /** plain values: the value in use; secrets: "••••" + last 4 */
  display: string;
  /** plain values saved in the admin (to prefill the box) */
  savedValue: string;
  updatedAt: string | null;
  updatedBy: string | null;
  /** saved, but it can't be decrypted (AUTH_SECRET changed): enter it again */
  unreadable: boolean;
  /** RECORDING_ENCRYPTION_KEY while recordings exist */
  locked: boolean;
};

export const mask = (v: string) => (v ? `••••${v.slice(-4)}` : "");
