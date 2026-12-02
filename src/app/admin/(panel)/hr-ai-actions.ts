"use server";

import { requireAdmin } from "@/lib/admin-session";
import { HrAiError, emailAssistant, hrAiConfigured, type AssistantDraft, type AssistantTurn } from "@/lib/hr-ai";

export type EmailAssistantResult = ({ ok: true } & AssistantDraft & { reply: string }) | { ok: false; message: string };

/** Whether the AI email assistant can be used (the Claude key is set). */
export async function hrAiReadyAction(): Promise<boolean> {
  await requireAdmin("applications");
  return hrAiConfigured();
}

/**
 * One turn of the "Write with AI" chat in the status email and manual email
 * forms (as GrowthValley's EmailAssistant). Nothing is sent from here.
 */
export async function emailAssistantAction(input: {
  status: string; name: string; position: string; kind?: "status" | "manual"; draft: AssistantDraft; history: AssistantTurn[]; prompt: string;
}): Promise<EmailAssistantResult> {
  await requireAdmin("applications");
  const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
  const prompt = str(input?.prompt, 2000).trim();
  if (!prompt) return { ok: false, message: "Write what the assistant should do." };
  try {
    const out = await emailAssistant({
      status: str(input.status, 40),
      name: str(input.name, 100),
      position: str(input.position, 160),
      kind: input.kind === "manual" ? "manual" : "status",
      draft: { subject: str(input.draft?.subject, 300), message: str(input.draft?.message, 6000), closing: str(input.draft?.closing, 6000) },
      history: (Array.isArray(input.history) ? input.history : []).slice(-20).map((h) => ({ role: h?.role === "assistant" ? "assistant" : "user", content: str(h?.content, 8000) })),
      prompt,
    });
    return { ok: true, ...out };
  } catch (e) {
    return { ok: false, message: e instanceof HrAiError ? e.message : "The AI assistant could not answer. Please try again." };
  }
}
