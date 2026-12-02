// Pure helpers for the top bar's notification bell (lib/notifications.ts):
// the unread count, as on GrowthValley's NotificationBell. Client-safe, no
// database code, so the tests can load it.

/**
 * New applications since "Mark all as read", in the bell's window: every one
 * when the user last read before the window began (the list may stop at
 * MAX_ITEMS), else the listed ones newer than that.
 */
export function freshApplications(seen: number, windowStart: string, total: number, listedAt: number[]): number {
  if (seen < Date.parse(`${windowStart}T00:00:00+05:30`)) return total;
  return listedAt.filter((at) => at > seen).length;
}

/**
 * The bell's count, as on GrowthValley: every unread item listed, but new
 * applications counted from the server's total (also those older than the
 * ones listed).
 */
export function unreadCount(items: { kind: string; unread: boolean }[], freshApps: number): number {
  const listedApps = items.filter((n) => n.kind === "application" && n.unread).length;
  return items.filter((n) => n.unread).length - listedApps + Math.max(listedApps, freshApps);
}
