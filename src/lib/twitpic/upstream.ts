import { createServerOnlyFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

/**
 * Set on a server-rendered page whose data the API could not deliver (slow, cold or down).
 * src/server.ts turns such a response into a 503 with Retry-After, so search engines come back
 * later instead of reading a half-empty page, and never drop it from the index as "noindex".
 */
export const UPSTREAM_DOWN_HEADER = "x-xvideo-upstream-down";

const mark = createServerOnlyFn(() => setResponseHeader(UPSTREAM_DOWN_HEADER, "1"));

/** In a loader: the API failed, so this server render is not the real page. No-op in the browser. */
export function markUpstreamDown(): void {
  if (typeof window !== "undefined") return;
  try {
    mark();
  } catch {
    // Outside a request (tests): nothing to mark.
  }
}
