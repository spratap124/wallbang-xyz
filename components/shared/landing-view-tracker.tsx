"use client";

import { useEffect } from "react";

import {
  SESSION_ID_COOKIE,
  hasAttributionParams,
  sanitizeLandingPath,
} from "@/lib/attribution";
import { track } from "@/lib/track";

function readSessionId(): string | null {
  const match = document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${SESSION_ID_COOKIE}=`));
  return match ? match.slice(SESSION_ID_COOKIE.length + 1) : null;
}

/**
 * Sends `landing_view` for the first page of a visit (one per `wb_sid`), and
 * again whenever a page is opened from a campaign URL (UTM params or a click
 * id), so ad clicks are always counted. Organic first pages give the
 * dashboard its "(organic/none)" baseline. Renders nothing.
 */
export function LandingViewTracker() {
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const fromCampaign = hasAttributionParams(url.searchParams);
      const sid = readSessionId();
      const seenKey = sid ? `wb_lv_${sid}` : null;
      const alreadySeen = seenKey ? window.sessionStorage.getItem(seenKey) === "1" : false;
      if (!fromCampaign && alreadySeen) return;
      if (seenKey) window.sessionStorage.setItem(seenKey, "1");
      track("landing_view", { path: sanitizeLandingPath(url.pathname) });
    } catch {
      // sessionStorage can be unavailable (privacy modes); never break the page.
    }
  }, []);

  return null;
}
