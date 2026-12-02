// The Google OAuth client pasted on Round 2 booking settings (GrowthValley's
// Google card): its checks. Pure, so unit tests and the page can load it.

export const CLIENT_ID_ERROR = "Paste the OAuth client ID from Google Cloud (it ends with .apps.googleusercontent.com).";
export const CLIENT_SECRET_MISSING = "Paste the OAuth client secret from Google Cloud.";
export const CLIENT_SECRET_ERROR = "This does not look like a Google client secret.";

/**
 * Checks the pasted client (GrowthValley's saveGoogleClient checks). An empty client ID with no
 * secret typed clears the page's client, so the API keys are used again.
 */
export function cleanGoogleClient(body: { clientId?: unknown; clientSecret?: unknown }, hasSecret: boolean): {
  value: { clientId: string; clientSecret: string; clear: boolean };
  errors: Record<string, string>;
} {
  const clientId = String(body.clientId ?? "").trim();
  const clientSecret = String(body.clientSecret ?? "").trim();
  const errors: Record<string, string> = {};
  if (!clientId && !clientSecret) return { value: { clientId: "", clientSecret: "", clear: true }, errors };
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) || clientId.length > 200) errors.clientId = CLIENT_ID_ERROR;
  if (!clientSecret && !hasSecret) errors.clientSecret = CLIENT_SECRET_MISSING;
  if (clientSecret && (clientSecret.length < 10 || clientSecret.length > 200)) errors.clientSecret = CLIENT_SECRET_ERROR;
  return { value: { clientId, clientSecret, clear: false }, errors };
}
