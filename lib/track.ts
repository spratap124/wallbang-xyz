/**
 * Browser-side first-party event beacon.
 *
 * `track()` never throws and never blocks the UI: it queues the event with
 * `navigator.sendBeacon` (which survives `steam://` protocol hand-offs and
 * page unloads) and falls back to `fetch(..., { keepalive: true })`.
 */

import type { ClientTrackEvent, ClientTrackProps } from "@/lib/tracking/logic";

export type { ClientTrackEvent, ClientTrackProps };

const ENDPOINT = "/api/t";

export function track(event: ClientTrackEvent, props: ClientTrackProps = {}): void {
  try {
    if (typeof window === "undefined") return;
    const body = JSON.stringify({ event, props });

    // text/plain keeps the beacon a CORS-safelisted request in every browser;
    // the endpoint parses the JSON body itself.
    const sent =
      typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "text/plain;charset=UTF-8" }));

    if (!sent) {
      void fetch(ENDPOINT, {
        method: "POST",
        body,
        keepalive: true,
        credentials: "same-origin",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
      }).catch(() => undefined);
    }
  } catch {
    // Tracking must never affect the page.
  }
}
