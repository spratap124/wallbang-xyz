"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  COOKIE_SETTINGS_EVENT,
  isAdsConfigured,
  loadAdsTag,
  readConsent,
  storeConsent,
  type ConsentChoice,
} from "@/lib/ads";

/**
 * Consent banner for the optional Google Ads tag. Renders nothing unless the
 * Ads tag is configured; loads the tag only after "Accept".
 */
export function AdsConsentBanner() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!isAdsConfigured()) return;
    const choice = readConsent();
    if (choice === "granted") loadAdsTag();
    if (choice === null) setOpen(true);

    const reopen = () => setOpen(true);
    window.addEventListener(COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  if (!open) return null;

  const choose = (choice: ConsentChoice) => {
    storeConsent(choice);
    if (choice === "granted") loadAdsTag();
    setOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Cookie consent"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-card/95 backdrop-blur"
    >
      <div className="container-wb flex flex-col gap-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground">We use cookies to measure our ads.</p>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="outline" onClick={() => choose("denied")}>
            Decline
          </Button>
          <Button size="sm" onClick={() => choose("granted")}>
            Accept
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Footer "Cookie settings" link; only when the Ads tag is configured. */
export function CookieSettingsLink() {
  if (!isAdsConfigured()) return null;

  return (
    <li>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(COOKIE_SETTINGS_EVENT))}
        className="text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        Cookie settings
      </button>
    </li>
  );
}
