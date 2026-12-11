/**
 * Browser-side first-party event beacon.
 *
 * `track()` never throws and never blocks the UI: it queues the event with
 * `navigator.sendBeacon` (which survives `steam://` protocol hand-offs and
 * page unloads) and falls back to `fetch(..., { keepalive: true })`.
 */

import { sendAdsConversionFor } from "@/lib/ads";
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

    // Optional Google Ads conversion (no-op without config and consent).
    sendAdsConversionFor(event, props);
  } catch {
    // Tracking must never affect the page.
  }
}

const SLUG = /^[A-Za-z0-9_.\-]{1,64}$/;

function slugOrUndefined(value: string | null | undefined): string | undefined {
  return value && SLUG.test(value) ? value : undefined;
}

/** `server_connect` for a Connect click. `server` is the registry id slug. */
export function trackServerConnect(input: {
  server: string;
  location: string;
  map?: string | null;
}): void {
  const server = slugOrUndefined(input.server);
  if (!server) return;
  track("server_connect", {
    server,
    location: input.location,
    ...(slugOrUndefined(input.map) ? { map: slugOrUndefined(input.map) } : {}),
  });
}

/** `server_copy_ip` for a copy IP / connect string click. */
export function trackServerCopyIp(input: { server: string; location: string }): void {
  const server = slugOrUndefined(input.server);
  if (!server) return;
  track("server_copy_ip", { server, location: input.location });
}

/** Tracked Discord link: `/go/discord` records the click server-side. */
export function discordHref(src: string): string {
  return `/go/discord?src=${encodeURIComponent(src)}`;
}
