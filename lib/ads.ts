/**
 * Optional Google Ads conversion tag (browser only).
 *
 * Active only in production builds with `NEXT_PUBLIC_GOOGLE_ADS_ID` set, and
 * only after the visitor accepts the cookie banner. Nothing from Google is
 * loaded before consent. First-party tracking (`lib/track.ts`) never depends
 * on this module.
 */

const ADS_ID = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID?.trim() ?? "";
const LABELS = {
  connect: process.env.NEXT_PUBLIC_ADS_LABEL_CONNECT?.trim() ?? "",
  checkout: process.env.NEXT_PUBLIC_ADS_LABEL_CHECKOUT?.trim() ?? "",
  purchase: process.env.NEXT_PUBLIC_ADS_LABEL_PURCHASE?.trim() ?? "",
};

export const CONSENT_STORAGE_KEY = "wb_ads_consent";
export const CONSENT_TTL_MS = 180 * 24 * 60 * 60 * 1000;
export const COOKIE_SETTINGS_EVENT = "wb:cookie-settings";

export type ConsentChoice = "granted" | "denied";

declare global {
  interface Window {
    __wbAdsLoaded?: boolean;
  }
}

/** True for production builds with an Ads id configured. */
export function isAdsConfigured(): boolean {
  return ADS_ID.length > 0 && process.env.NODE_ENV === "production";
}

/** Stored, unexpired consent choice, or null when the visitor has not chosen. */
export function readConsent(now = Date.now()): ConsentChoice | null {
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { choice?: unknown; ts?: unknown };
    if (parsed.choice !== "granted" && parsed.choice !== "denied") return null;
    if (typeof parsed.ts !== "number" || now - parsed.ts > CONSENT_TTL_MS) return null;
    return parsed.choice;
  } catch {
    return null;
  }
}

export function storeConsent(choice: ConsentChoice): void {
  try {
    window.localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ choice, ts: Date.now() }),
    );
  } catch {
    // Storage unavailable: the banner simply shows again next visit.
  }
}

function hasConsent(): boolean {
  return isAdsConfigured() && readConsent() === "granted";
}

/**
 * Load gtag for Ads with Consent Mode v2: defaults denied, then updated for
 * the measurement the visitor accepted (no ad personalization). Call only
 * after consent.
 */
export function loadAdsTag(): void {
  if (typeof window === "undefined" || !hasConsent() || window.__wbAdsLoaded) return;
  window.__wbAdsLoaded = true;

  window.dataLayer = window.dataLayer ?? [];
  const createdGtag = typeof window.gtag !== "function";
  if (createdGtag) {
    window.gtag = function gtag() {
      // gtag.js expects the `arguments` object itself on the data layer.
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
  }
  const gtag = window.gtag!;
  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    wait_for_update: 500,
  });
  gtag("consent", "update", {
    ad_storage: "granted",
    ad_user_data: "granted",
    ad_personalization: "denied",
  });

  if (!document.querySelector(`script[data-wb-ads="${ADS_ID}"]`)) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ADS_ID)}`;
    script.dataset.wbAds = ADS_ID;
    document.head.appendChild(script);
  }
  if (createdGtag) gtag("js", new Date());
  gtag("config", ADS_ID);
}

function sendConversion(label: string, params: Record<string, unknown>): void {
  if (!label || !hasConsent()) return;
  loadAdsTag();
  window.gtag?.("event", "conversion", { send_to: `${ADS_ID}/${label}`, ...params });
}

/** Mirror selected first-party events as Ads conversions (consented only). */
export function sendAdsConversionFor(
  event: string,
  props: { value?: number } = {},
): void {
  try {
    if (event === "server_connect") {
      sendConversion(LABELS.connect, {});
    } else if (event === "vip_checkout_start") {
      sendConversion(LABELS.checkout, {
        ...(typeof props.value === "number" ? { value: props.value } : {}),
        currency: "INR",
      });
    }
  } catch {
    // Never affect the page.
  }
}

/**
 * Purchase conversion, sent once per order from the success page after the
 * server has confirmed payment.
 */
export function sendAdsPurchaseConversion(input: { orderId: string; value: number }): void {
  try {
    if (!LABELS.purchase || !hasConsent()) return;
    const sentKey = `wb_ads_purchase_${input.orderId}`;
    if (window.localStorage.getItem(sentKey)) return;
    sendConversion(LABELS.purchase, {
      value: input.value,
      currency: "INR",
      transaction_id: input.orderId,
    });
    window.localStorage.setItem(sentKey, "1");
  } catch {
    // Never affect the page.
  }
}
