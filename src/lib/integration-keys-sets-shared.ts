// Settings → Connected services (GrowthValley's IntegrationSettings): several
// named sets of keys per service ("Main", "Backup"), one "In use". Client-safe:
// the page, the server actions and the tests share these definitions and the
// pure rules (no database code). Storage and the cache: integration-keys.ts.

import { keyDef } from "./integration-keys-shared.ts";

export type SetGroup = "smtp" | "speech" | "google" | "whatsapp" | "recordings" | "r2";

export const SETS_MAX = 10;
export const SET_LABEL_MAX = 60;
/** The keys saved one by one before sets existed: shown (and kept) as the set "Main". */
export const LEGACY_SET_ID = "legacy";

export type SetGroupDef = {
  group: SetGroup;
  title: string;
  about: string;
  /** "Add a new key / set / bucket" */
  noun: string;
  /** API key names (KEY_DEFS) kept in one set */
  fields: string[];
  /** fields that must be filled (see requiredFor for the S3 bucket) */
  required: string[];
  /**
   * Fields that say where a secret is sent: a saved secret is kept for an
   * empty secret box only while these stay the same (GrowthValley's
   * SECRET_BOUND), so a saved secret is never sent to another account.
   */
  bound: string[];
};

export const SET_GROUPS: SetGroupDef[] = [
  {
    group: "smtp", title: "Company email (SMTP)", noun: "set",
    about: "The company mailbox that sends every automatic email: application notices to HR, thank-yous and AI interview invitations to applicants, Round 2 booking emails and password-reset codes. Users who haven’t set their own mail server (“Your email (SMTP)”) send through it too.",
    fields: ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "SMTP_USER", "SMTP_PASS", "SMTP_FROM_NAME", "SMTP_FROM_EMAIL"],
    required: ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"],
    // GrowthValley's SECRET_BOUND (host, port, user), and the security: the password never goes to another server or unencrypted.
    bound: ["SMTP_HOST", "SMTP_PORT", "SMTP_SECURITY", "SMTP_USER"],
  },
  {
    group: "recordings", title: "Interview recordings", noun: "set",
    about: "Where AI interview recordings are kept: MongoDB (GridFS) or a private Amazon S3 bucket. Every recording is encrypted before it is stored.",
    fields: ["RECORDING_STORAGE", "S3_RECORDINGS_BUCKET", "AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
    required: ["RECORDING_STORAGE"],
    bound: ["AWS_ACCESS_KEY_ID", "S3_RECORDINGS_BUCKET"],
  },
  {
    group: "r2", title: "Cloudflare R2 (file storage)", noun: "bucket",
    about: "A private Cloudflare R2 bucket (or any S3-compatible store) for résumés and AI interview recordings: choose it in Settings → File storage. Every file remembers the set it was saved with, so switching sets only affects new files; a set that still holds files can't be removed.",
    fields: ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT", "R2_REGION"],
    required: ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"],
    bound: ["R2_ACCOUNT_ID", "R2_ENDPOINT", "R2_ACCESS_KEY_ID"],
  },
  {
    group: "whatsapp", title: "WhatsApp Business (Meta Cloud API)", noun: "set",
    about: "Sends AI interview invitations and reminders on WhatsApp with templates approved by Meta. Without it only email is used.",
    fields: ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_API_VERSION"],
    required: ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"],
    bound: ["WHATSAPP_PHONE_NUMBER_ID"],
  },
  {
    group: "speech", title: "Speech-to-text (Deepgram)", noun: "key",
    about: "Turns candidates’ spoken AI interview answers into text live, while they speak, in every browser. Without it the browser’s own speech recognition is used (Chrome and Edge only, slower).",
    fields: ["DEEPGRAM_API_KEY", "DEEPGRAM_MODEL", "DEEPGRAM_LANGUAGE"],
    required: ["DEEPGRAM_API_KEY"],
    bound: [],
  },
  {
    group: "google", title: "Google Calendar", noun: "set",
    about: "An OAuth web client from Google Cloud Console with the Calendar API turned on. After saving, connect the calendar in AI interviews → Settings. Switching to a set with another client ID disconnects the current calendar.",
    fields: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    required: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    bound: ["GOOGLE_CLIENT_ID"],
  },
];

export const setGroupDef = (g: string) => SET_GROUPS.find((d) => d.group === g);
export const isSetGroup = (g: unknown): g is SetGroup => typeof g === "string" && !!setGroupDef(g);
/** Every key name kept in sets (the single-value form no longer shows these). */
export const SET_KEY_NAMES: readonly string[] = SET_GROUPS.flatMap((d) => d.fields);
export const setGroupOfKey = (name: string) => SET_GROUPS.find((d) => d.fields.includes(name))?.group;

/** The required fields for these values (S3 storage also needs a bucket). */
export function requiredFor(group: SetGroup, values: Record<string, string>): string[] {
  const def = setGroupDef(group)!;
  return group === "recordings" && values.RECORDING_STORAGE === "s3" ? [...def.required, "S3_RECORDINGS_BUCKET"] : def.required;
}

/** Whether the values are enough for the service to work. */
export const setReady = (group: SetGroup, values: Record<string, string>) =>
  requiredFor(group, values).every((n) => !!values[n]) && (group !== "r2" || !!(values.R2_ACCOUNT_ID || values.R2_ENDPOINT));

export type SetField = {
  name: string;
  label: string;
  secret: boolean;
  required: boolean;
  hint: string;
  placeholder: string;
  options?: { value: string; label: string }[];
  /** plain values: the value in the server's .env; secrets: "set" or "" */
  envValue: string;
};

export type LastTest = { ok: boolean; at: string; message?: string };

export type SetView = {
  id: string;
  label: string;
  active: boolean;
  ready: boolean;
  /** plain values (to edit them); secrets only as secretHints */
  values: Record<string, string>;
  /** "••••" + last 4 characters of each saved secret */
  secretHints: Record<string, string>;
  /** names of saved secrets that can't be decrypted any more (AUTH_SECRET changed) */
  unreadable: string[];
  createdAt: string | null;
  createdBy: string;
  updatedAt: string | null;
  updatedBy: string;
  lastTest: LastTest | null;
};

export type GroupView = {
  group: SetGroup;
  title: string;
  about: string;
  noun: string;
  /** the service works with the values in use (a set, else .env / defaults) */
  ready: boolean;
  /** where the values in use come from */
  source: "set" | "env" | "none";
  /** .env alone would be enough (what is used once the last set is removed) */
  envReady: boolean;
  maxSets: number;
  fields: SetField[];
  sets: SetView[];
};

/** The status badge, as on GrowthValley: "On · using “Main”". */
export function groupStatusText(g: Pick<GroupView, "ready" | "sets">): string {
  if (!g.ready) return "Not set up";
  const using = g.sets.find((s) => s.active);
  return using ? `On · using “${using.label}”` : "On · from the server settings (.env)";
}

/** The newest set (by when it was added): the one used when the set in use is removed. */
export function newestSet<T extends { createdAt: string | Date | null }>(sets: T[]): T | undefined {
  return [...sets].sort((a, b) => +new Date(b.createdAt ?? 0) - +new Date(a.createdAt ?? 0))[0];
}

/** The confirm message's second half: what is used after removing this set. */
export function afterRemoveSetText(g: Pick<GroupView, "sets" | "envReady">, id: string): string {
  const s = g.sets.find((x) => x.id === id);
  if (!s?.active) return "";
  const next = newestSet(g.sets.filter((x) => x.id !== id));
  if (next) return ` “${next.label}” will be used instead.`;
  return g.envReady ? " The settings in the server's .env will be used again." : " This service stops being used until it is set up again.";
}

/** Whether a saved secret may be kept for an empty secret box (the bound fields didn't change). */
export function sameTarget(group: SetGroup, form: Record<string, string>, saved: Record<string, string>): boolean {
  const def = setGroupDef(group)!;
  const norm = (n: string, v: string | undefined) => (v?.trim() || keyDef(n)?.defaultValue || "").toLowerCase();
  return def.bound.every((n) => norm(n, form[n]) === norm(n, saved[n]));
}

/**
 * Checks a set's form. Empty secret boxes keep the saved secrets of `saved`
 * (the set being edited) while the bound fields stay the same. Returns the
 * full values (empty = not set) and the field errors.
 */
export function setValuesFromForm(
  group: SetGroup,
  form: Record<string, unknown>,
  saved: Record<string, string> = {}
): { values: Record<string, string>; errors: Record<string, string> } {
  const def = setGroupDef(group)!;
  const errors: Record<string, string> = {};
  const values: Record<string, string> = {};
  const text: Record<string, string> = {};
  for (const n of def.fields) {
    const raw = form[n];
    if (raw !== undefined && raw !== null && typeof raw !== "string") errors[n] = `${keyDef(n)!.label}: enter text.`;
    text[n] = typeof raw === "string" ? raw.trim() : "";
  }
  const keep = sameTarget(group, text, saved);
  for (const n of def.fields) {
    if (errors[n]) continue;
    const d = keyDef(n)!;
    let v = text[n];
    if (d.secret && !v) v = keep ? saved[n] || "" : "";
    values[n] = v;
    if (v) {
      const err = d.check(v);
      if (err) errors[n] = err;
    }
  }
  for (const n of requiredFor(group, values)) {
    if (!values[n] && !errors[n]) {
      const d = keyDef(n)!;
      errors[n] = d.secret && saved[n] && !keep
        ? `Enter the ${lowerLabel(d.label)} again: ${keyDef(def.bound[0])?.label ?? "the account"} changed.`
        : `Enter the ${lowerLabel(d.label)}.`;
    }
  }
  return { values, errors };
}

/** The security an SMTP set uses: "auto" (or empty) follows the port, SSL/TLS on 465 and STARTTLS otherwise. */
export function smtpSecurityOf(security: string | undefined, port: string | number | undefined): "ssl" | "starttls" | "none" {
  if (security === "ssl" || security === "starttls" || security === "none") return security;
  return (Number(port) || 465) === 465 ? "ssl" : "starttls";
}
export const smtpSecurityLabel = (s: "ssl" | "starttls" | "none") => ({ ssl: "SSL/TLS", starttls: "STARTTLS", none: "no encryption" })[s];

/** "Access token" → "access token"; names (Deepgram, OAuth, AWS, S3) stay as they are. */
const KEEP_CASE = ["Deepgram", "OAuth", "AWS", "S3", "Graph", "SMTP"];
const lowerLabel = (l: string) => (KEEP_CASE.includes(l.split(" ")[0]) ? l : l.charAt(0).toLowerCase() + l.slice(1));

/** Field errors of the name box; empty when it is fine. */
export function setLabelError(label: string): string {
  const l = label.trim();
  if (!l) return "Give it a name, e.g. Main or Backup.";
  if (l.length > SET_LABEL_MAX) return `Use ${SET_LABEL_MAX} characters or fewer.`;
  return "";
}

/** A short description of a saved set for the list (never a secret). */
export function setDetails(group: SetGroup, s: Pick<SetView, "values" | "secretHints">): string {
  const v = s.values;
  const place =
    group === "smtp"
      ? `${v.SMTP_HOST || "—"}:${v.SMTP_PORT || "465"} · ${smtpSecurityLabel(smtpSecurityOf(v.SMTP_SECURITY, v.SMTP_PORT))} · ${v.SMTP_USER || "—"}${v.SMTP_FROM_EMAIL ? ` · sender ${v.SMTP_FROM_EMAIL}` : ""}`
      : group === "recordings"
      ? v.RECORDING_STORAGE === "s3" ? `S3 bucket ${v.S3_RECORDINGS_BUCKET || "—"} (${v.AWS_REGION || keyDef("AWS_REGION")!.defaultValue})` : "MongoDB (GridFS)"
      : group === "whatsapp"
        ? `Phone number ID ${v.WHATSAPP_PHONE_NUMBER_ID || "—"}`
        : group === "speech"
          ? `Model ${v.DEEPGRAM_MODEL || "nova-3"} · language ${v.DEEPGRAM_LANGUAGE || "auto"}`
          : `Client ID ${v.GOOGLE_CLIENT_ID || "—"}`;
  const secrets = Object.entries(s.secretHints)
    .filter(([, h]) => h)
    .map(([n, h]) => `${keyDef(n)?.label ?? n} ${h}`);
  return [place, ...secrets].join(" · ");
}

// --- stored shapes (server code reads and writes them; integration-keys.ts) ---------------------

/** One saved set of a service's keys (Settings → Connected services); every value encrypted. */
export type StoredSet = {
  id: string;
  label: string;
  values: Record<string, { enc: string; last4: string }>;
  createdAt: Date;
  createdBy: string;
  updatedAt: Date;
  updatedBy: string;
  lastTest?: { ok: boolean; at: Date; message?: string } | null;
};
export type StoredGroup = {
  active: string | null;
  sets: StoredSet[];
  /** the last change of this service (add, edit, use, remove): the email-health note's "mailbox changed" */
  changedAt?: Date;
};

/**
 * A service's saved sets. Keys saved one by one before sets existed (values.*)
 * become one set "Main" (id "legacy"), in use: migrated on read, written as a
 * real set on the next change (integration-keys-sets.ts).
 */
export function groupStateOf(doc: { values?: Record<string, { enc: string; last4: string; updatedAt: Date; updatedBy: string }>; sets?: Partial<Record<SetGroup, StoredGroup>> } | null | undefined, group: SetGroup): StoredGroup {
  const stored = doc?.sets?.[group];
  if (stored) return { active: stored.active ?? null, sets: [...(stored.sets ?? [])], ...(stored.changedAt ? { changedAt: stored.changedAt } : {}) };
  const def = SET_GROUPS.find((d) => d.group === group)!;
  const legacy = def.fields.filter((n) => doc?.values?.[n]);
  if (!legacy.length) return { active: null, sets: [] };
  const entries = legacy.map((n) => doc!.values![n]);
  const newest = entries.reduce((a, b) => (+new Date(b.updatedAt) > +new Date(a.updatedAt) ? b : a));
  const oldest = entries.reduce((a, b) => (+new Date(b.updatedAt) < +new Date(a.updatedAt) ? b : a));
  return {
    active: LEGACY_SET_ID,
    sets: [{
      id: LEGACY_SET_ID, label: "Main",
      values: Object.fromEntries(legacy.map((n) => [n, { enc: doc!.values![n].enc, last4: doc!.values![n].last4 }])),
      createdAt: new Date(oldest.updatedAt), createdBy: oldest.updatedBy,
      updatedAt: new Date(newest.updatedAt), updatedBy: newest.updatedBy, lastTest: null,
    }],
  };
}
