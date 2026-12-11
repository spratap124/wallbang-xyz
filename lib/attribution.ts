/**
 * First-party campaign attribution.
 *
 * `wb_attr` keeps the first and the latest marketing touch (UTM fields plus
 * whether an ad click id was present). `wb_sid` is an anonymous, random,
 * 30-minute rolling visit id used only to count unique visits.
 *
 * This module is runtime-neutral (middleware/edge, route handlers and the
 * browser all import it) and has no side effects.
 */

export const ATTRIBUTION_COOKIE = "wb_attr";
export const SESSION_ID_COOKIE = "wb_sid";

export const ATTRIBUTION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
export const SESSION_ID_MAX_AGE_SECONDS = 30 * 60;

/** Cookie values above this size are trimmed before being written. */
export const ATTRIBUTION_MAX_COOKIE_BYTES = 1000;

export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export const CLICK_ID_KEYS = ["gclid", "gbraid", "wbraid"] as const;

export type UtmKey = (typeof UTM_KEYS)[number];

export type AttributionTouch = {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  has_click_id: boolean;
  /**
   * Raw Google click id (gclid, or gbraid/wbraid when that is all there is).
   * Lives in the cookie and on payment records only; never in track_events
   * and never sent back to Google from the browser.
   */
  gclid?: string;
  landing_path: string;
  ts: string;
};

export type Attribution = {
  first: AttributionTouch;
  last: AttributionTouch;
};

const UTM_VALUE_MAX = 64;
const PATH_MAX = 100;
const CLICK_ID_MAX = 150;

/** Keep UTM values to a small, safe alphabet: no PII-shaped free text, no markup. */
export function sanitizeUtmValue(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._\-+ ]/g, "")
    .slice(0, UTM_VALUE_MAX)
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeClickId(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_\-]/g, "").slice(0, CLICK_ID_MAX);
  return cleaned.length > 0 ? cleaned : null;
}

export function sanitizeLandingPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/")) return "/";
  return raw.replace(/[^A-Za-z0-9/._\-~]/g, "").slice(0, PATH_MAX) || "/";
}

/** True when the query string carries any UTM field or Google click id. */
export function hasAttributionParams(params: URLSearchParams): boolean {
  return (
    UTM_KEYS.some((key) => sanitizeUtmValue(params.get(key)) !== null) ||
    CLICK_ID_KEYS.some((key) => sanitizeClickId(params.get(key)) !== null)
  );
}

/** Build a touch from a landing URL, or null when it carries no attribution. */
export function touchFromUrl(
  url: URL,
  now: Date = new Date(),
): AttributionTouch | null {
  const params = url.searchParams;
  if (!hasAttributionParams(params)) return null;

  const clickId =
    sanitizeClickId(params.get("gclid")) ??
    sanitizeClickId(params.get("gbraid")) ??
    sanitizeClickId(params.get("wbraid"));

  const touch: AttributionTouch = {
    utm_source: sanitizeUtmValue(params.get("utm_source")),
    utm_medium: sanitizeUtmValue(params.get("utm_medium")),
    utm_campaign: sanitizeUtmValue(params.get("utm_campaign")),
    utm_content: sanitizeUtmValue(params.get("utm_content")),
    utm_term: sanitizeUtmValue(params.get("utm_term")),
    has_click_id: clickId !== null,
    landing_path: sanitizeLandingPath(url.pathname),
    ts: now.toISOString(),
  };
  if (clickId) touch.gclid = clickId;
  return touch;
}

/** `first` is never overwritten; `last` always becomes the newest touch. */
export function mergeAttribution(
  existing: Attribution | null,
  touch: AttributionTouch,
): Attribution {
  return {
    first: existing?.first ?? touch,
    last: touch,
  };
}

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Serialize for the cookie (base64url JSON), trimming optional detail until
 * it fits under ATTRIBUTION_MAX_COOKIE_BYTES. The click id is the first thing
 * dropped from `first` (the order record captures `last`).
 */
export function encodeAttribution(attribution: Attribution): string {
  const attempt = (value: Attribution) => base64UrlEncode(JSON.stringify(value));

  let candidate: Attribution = {
    first: { ...attribution.first },
    last: { ...attribution.last },
  };
  let encoded = attempt(candidate);
  if (encoded.length <= ATTRIBUTION_MAX_COOKIE_BYTES) return encoded;

  delete candidate.first.gclid;
  encoded = attempt(candidate);
  if (encoded.length <= ATTRIBUTION_MAX_COOKIE_BYTES) return encoded;

  const shorten = (touch: AttributionTouch): AttributionTouch => ({
    ...touch,
    utm_term: touch.utm_term?.slice(0, 16) ?? null,
    utm_content: touch.utm_content?.slice(0, 32) ?? null,
    landing_path: touch.landing_path.slice(0, 32),
  });
  candidate = { first: shorten(candidate.first), last: shorten(candidate.last) };
  encoded = attempt(candidate);
  if (encoded.length <= ATTRIBUTION_MAX_COOKIE_BYTES) return encoded;

  delete candidate.last.gclid;
  encoded = attempt(candidate);
  if (encoded.length <= ATTRIBUTION_MAX_COOKIE_BYTES) return encoded;

  // Last resort for pathological input: cap every field hard.
  const cap = (value: string | null) => value?.slice(0, 24) ?? null;
  const tiny = (touch: AttributionTouch): AttributionTouch => ({
    ...touch,
    utm_source: cap(touch.utm_source),
    utm_medium: cap(touch.utm_medium),
    utm_campaign: cap(touch.utm_campaign),
    utm_content: cap(touch.utm_content),
    utm_term: cap(touch.utm_term),
  });
  return attempt({ first: tiny(candidate.first), last: tiny(candidate.last) });
}

function parseTouch(value: unknown): AttributionTouch | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const str = (key: string) =>
    typeof raw[key] === "string" ? sanitizeUtmValue(raw[key] as string) : null;
  const ts = typeof raw.ts === "string" && !Number.isNaN(Date.parse(raw.ts)) ? raw.ts : null;
  if (!ts) return null;

  const touch: AttributionTouch = {
    utm_source: str("utm_source"),
    utm_medium: str("utm_medium"),
    utm_campaign: str("utm_campaign"),
    utm_content: str("utm_content"),
    utm_term: str("utm_term"),
    has_click_id: raw.has_click_id === true,
    landing_path: sanitizeLandingPath(
      typeof raw.landing_path === "string" ? raw.landing_path : "/",
    ),
    ts,
  };
  const gclid = typeof raw.gclid === "string" ? sanitizeClickId(raw.gclid) : null;
  if (gclid) touch.gclid = gclid;
  return touch;
}

/** Parse a cookie value; returns null for anything missing or tampered. */
export function decodeAttribution(value: string | null | undefined): Attribution | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(value)) as Record<string, unknown>;
    const first = parseTouch(parsed.first);
    const last = parseTouch(parsed.last);
    if (!first || !last) return null;
    return { first, last };
  } catch {
    return null;
  }
}

/** The touch used for reporting: latest, falling back to first. */
export function reportingTouch(attribution: Attribution | null): AttributionTouch | null {
  return attribution?.last ?? attribution?.first ?? null;
}

/** Copy without raw click ids, for places that must not hold them. */
export function withoutClickIds(attribution: Attribution): Attribution {
  const strip = (touch: AttributionTouch): AttributionTouch => {
    const copy = { ...touch };
    delete copy.gclid;
    return copy;
  };
  return { first: strip(attribution.first), last: strip(attribution.last) };
}

const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidSessionId(value: string | null | undefined): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

export function attributionCookieOptions(secure: boolean) {
  return {
    path: "/",
    sameSite: "lax" as const,
    secure,
    httpOnly: false,
    maxAge: ATTRIBUTION_MAX_AGE_SECONDS,
  };
}

export function sessionIdCookieOptions(secure: boolean) {
  return {
    path: "/",
    sameSite: "lax" as const,
    secure,
    httpOnly: false,
    maxAge: SESSION_ID_MAX_AGE_SECONDS,
  };
}

/** Browser-side read of `wb_attr` (it is deliberately not httpOnly). */
export function readAttributionFromDocument(): Attribution | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((part) => part.startsWith(`${ATTRIBUTION_COOKIE}=`));
  if (!match) return null;
  return decodeAttribution(decodeURIComponent(match.slice(ATTRIBUTION_COOKIE.length + 1)));
}

/** Razorpay order notes for campaign reporting in the Razorpay dashboard. */
export function attributionNotes(attribution: Attribution | null): Record<string, string> {
  const touch = reportingTouch(attribution);
  const notes: Record<string, string> = {};
  if (touch?.utm_content) notes.utm_content = touch.utm_content;
  if (touch?.utm_campaign) notes.utm_campaign = touch.utm_campaign;
  return notes;
}

/** Attribution kept on the user record: no click ids, organic = nulls. */
export type UserAttribution = {
  first: AttributionTouch | null;
  last: AttributionTouch | null;
  /** When the account was created (first sign-in). */
  captured_at: string;
};

export function userAttributionFrom(
  attribution: Attribution | null,
  now: Date = new Date(),
): UserAttribution {
  const stripped = attribution ? withoutClickIds(attribution) : null;
  return {
    first: stripped?.first ?? null,
    last: stripped?.last ?? null,
    captured_at: now.toISOString(),
  };
}
