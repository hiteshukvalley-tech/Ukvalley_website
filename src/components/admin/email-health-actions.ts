"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { resetEmailHealthCache, undeliveredInvites } from "@/lib/email-health";
import { extendLinkWindow, resendInvitation } from "@/lib/ai-interview/hr-tools";
import { sharedLimited } from "@/lib/shared-limit";

export type ResendInvitesResult = { ok: boolean; message: string };

/**
 * 5 runs per user in 15 minutes (GrowthValley's limit on "Send invitations again"), counted in
 * MongoDB (shared-limit.ts) so a restart does not reset it.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_RUNS = 5;
/** Stop after this many failures in a row: the mailbox is still not working. */
const STOP_AFTER_FAILS = 3;
const DAY_MS = 24 * 3600_000;

/**
 * Sends the invitation email again to every open AI interview whose invitation
 * never went out (the email-health note). A link closing within a day gets 2
 * more days, so the candidate still has time to take it.
 */
export async function resendUndeliveredInvitesAction(): Promise<ResendInvitesResult> {
  const me = await requireAdmin("ai-interviews");
  if (!canUseArea(me.role, me.access, "ai-interviews")) return { ok: false, message: "You don't have access to AI interviews." };
  if (await sharedLimited("resend-invites", me.id, WINDOW_MS, MAX_RUNS)) return { ok: false, message: "Too many tries. Wait a few minutes, then try again." };

  const invites = await undeliveredInvites();
  if (!invites.length) return { ok: true, message: "Every open AI interview has its invitation. Nothing to send." };
  let sent = 0;
  let extended = 0;
  let failed = 0;
  let failedInRow = 0;
  let stopped = false;
  for (const inv of invites) {
    try {
      if (inv.closesAt && new Date(inv.closesAt).getTime() - Date.now() < DAY_MS) {
        await extendLinkWindow(inv.id, 48, me.email);
        extended++;
      }
      await resendInvitation(inv.id, me.email);
      sent++;
      failedInRow = 0;
    } catch (e) {
      failed++;
      failedInRow++;
      console.error(`[email health] resend of ${inv.id} failed:`, e instanceof Error ? e.message : e);
      if (failedInRow >= STOP_AFTER_FAILS) {
        stopped = true;
        break;
      }
    }
  }
  resetEmailHealthCache();
  revalidatePath("/admin", "layout");
  const parts = [`${sent} invitation(s) queued to be sent again.`];
  if (failed) parts.push(`${failed} could not be sent (see the interview's page).`);
  if (extended) parts.push(`${extended} link(s) closing within a day got 2 more days.`);
  if (stopped) parts.push("Stopped after 3 failures in a row: check the company email (SMTP) first.");
  return { ok: sent > 0, message: parts.join(" ") };
}
