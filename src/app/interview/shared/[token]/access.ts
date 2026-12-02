import "server-only";
import { clientIp } from "@/lib/client-ip";
import { makeLimiter } from "@/lib/ai-interview/rate-limit";

// Per IP: 60 page/PDF requests and 600 recording requests (seeking) in 15 minutes, as on GrowthValley.
const pageLimit = makeLimiter(15 * 60_000, 60);
const mediaLimit = makeLimiter(15 * 60_000, 600);

export const sharedLimited = (headers: Headers, kind: "page" | "media") => (kind === "page" ? pageLimit : mediaLimit)(clientIp(headers));
