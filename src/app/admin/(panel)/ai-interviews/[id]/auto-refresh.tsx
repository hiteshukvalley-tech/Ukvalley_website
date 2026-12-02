"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** While the AI is scoring, reload the page's data every few seconds (GrowthValley polls every 4 s). */
export function AutoRefresh({ everyMs = 4000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(t);
  }, [router, everyMs]);
  return null;
}
