/**
 * Pure tracking rules shared by the event store, `/api/t`, `/go/discord` and
 * tests. No I/O, no server-only imports.
 */

import { z } from "zod";

import type { Attribution } from "@/lib/attribution";

export const TRACK_EVENTS = [
  "landing_view",
  "server_connect",
  "server_copy_ip",
  "discord_click",
  "steam_signin",
  "vip_checkout_start",
  "vip_purchase",
  "server_first_join",
] as const;

export type TrackEvent = (typeof TRACK_EVENTS)[number];

/** The only events a browser may submit to `/api/t`. */
export const CLIENT_TRACK_EVENTS = [
  "landing_view",
  "server_connect",
  "server_copy_ip",
  "discord_click",
  "vip_checkout_start",
] as const satisfies readonly TrackEvent[];

export type ClientTrackEvent = (typeof CLIENT_TRACK_EVENTS)[number];

export type UaClass = "mobile" | "desktop" | "bot";

export const TRACK_BODY_MAX_BYTES = 2048;
export const TRACK_RATE_LIMIT = 30;
export const TRACK_RATE_WINDOW_MS = 60_000;
export const TRACK_DEDUPE_WINDOW_MS = 3_000;
export const TRACK_RETENTION_DAYS = 180;

const slug = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.\-]+$/);

/** Allow-listed props. Unknown keys are rejected, not silently dropped. */
export const clientPropsSchema = z
  .object({
    server: slug.optional(),
    map: slug.optional(),
    location: slug.optional(),
    plan: slug.optional(),
    duration_months: z.number().int().min(0).max(1200).optional(),
    value: z.number().min(0).max(10_000_000).optional(),
    path: z
      .string()
      .max(200)
      .regex(/^\/[A-Za-z0-9/._\-~]*$/)
      .optional(),
  })
  .strict();

export type ClientTrackProps = z.infer<typeof clientPropsSchema>;

export const clientEventSchema = z
  .object({
    event: z.enum(CLIENT_TRACK_EVENTS),
    props: clientPropsSchema.default({}),
  })
  .strict();

export type ParsedClientEvent = z.infer<typeof clientEventSchema>;

export type ParseResult =
  | { ok: true; value: ParsedClientEvent }
  | { ok: false; status: 400 | 413; reason: string };

/** Size cap, JSON parse and schema validation for an `/api/t` body. */
export function parseClientEventBody(raw: string): ParseResult {
  if (new TextEncoder().encode(raw).length > TRACK_BODY_MAX_BYTES) {
    return { ok: false, status: 413, reason: "too_large" };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, reason: "invalid_json" };
  }
  const parsed = clientEventSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, status: 400, reason: "invalid_event" };
  }
  return { ok: true, value: parsed.data };
}

const BOT_PATTERN =
  /bot\b|bot\/|crawl|spider|slurp|googlebot|adsbot|mediapartners-google|google-inspectiontool|googleother|apis-google|feedfetcher|lighthouse|chrome-lighthouse|pagespeed|headlesschrome|phantomjs|puppeteer|playwright|selenium|webdriver|python-requests|python-urllib|aiohttp|curl\/|wget\/|httpie|go-http-client|okhttp|java\/|libwww|axios\/|node-fetch|undici|facebookexternalhit|embedly|discordbot|twitterbot|slackbot|telegrambot|whatsapp|preview|monitor|uptime|pingdom|statuscake/i;

const MOBILE_PATTERN = /mobi|android|iphone|ipad|ipod|windows phone|opera mini|silk/i;

export function classifyUserAgent(ua: string | null | undefined): UaClass {
  if (!ua || ua.trim().length < 10) return "bot";
  if (BOT_PATTERN.test(ua)) return "bot";
  if (MOBILE_PATTERN.test(ua)) return "mobile";
  return "desktop";
}

/** Stable key for "identical (sid, event, props)". */
export function dedupeKey(
  sid: string | null,
  event: string,
  props: Record<string, unknown>,
): string {
  const sorted = Object.keys(props)
    .sort()
    .map((key) => [key, props[key]]);
  return `${sid ?? "-"}|${event}|${JSON.stringify(sorted)}`;
}

/** In-memory 3-second dedupe window. `now` is injectable for tests. */
export class RecentEventFilter {
  private readonly seen = new Map<string, number>();

  constructor(private readonly windowMs = TRACK_DEDUPE_WINDOW_MS) {}

  /** True when this key was already seen inside the window (a duplicate). */
  isDuplicate(key: string, now = Date.now()): boolean {
    const previous = this.seen.get(key);
    if (this.seen.size > 5000) this.sweep(now);
    if (previous !== undefined && now - previous < this.windowMs) {
      return true;
    }
    this.seen.set(key, now);
    return false;
  }

  private sweep(now: number): void {
    for (const [key, ts] of this.seen) {
      if (now - ts >= this.windowMs) this.seen.delete(key);
    }
  }
}

/** UTC day used to rotate the IP-hash salt daily. */
export function saltDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Columns derived from a visitor's attribution cookie. */
export type AttributionColumns = {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  first_utm_content: string | null;
  landing_path: string | null;
};

export function attributionColumns(attribution: Attribution | null): AttributionColumns {
  const touch = attribution?.last ?? attribution?.first ?? null;
  return {
    utm_source: touch?.utm_source ?? null,
    utm_medium: touch?.utm_medium ?? null,
    utm_campaign: touch?.utm_campaign ?? null,
    utm_content: touch?.utm_content ?? null,
    utm_term: touch?.utm_term ?? null,
    first_utm_content: attribution?.first.utm_content ?? null,
    landing_path: touch?.landing_path ?? null,
  };
}

// --- Discord invite selection (`/go/discord`) ---

const INVITE_CODE = /^[A-Za-z0-9-]{2,32}$/;
const SRC_PATTERN = /^[a-z0-9_-]{1,32}$/;

export type DiscordInvites = Record<string, string>;

/** Parse `DISCORD_INVITES` JSON, keeping only well-formed invite codes. */
export function parseDiscordInvites(raw: string | null | undefined): DiscordInvites {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const invites: DiscordInvites = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && INVITE_CODE.test(value.trim())) {
        invites[key] = value.trim();
      }
    }
    return invites;
  } catch {
    return {};
  }
}

export function sanitizeDiscordSrc(raw: string | null | undefined): string {
  const value = (raw ?? "").trim().toLowerCase();
  return SRC_PATTERN.test(value) ? value : "unknown";
}

/** Extract an invite code from a discord.gg / discord.com/invite URL. */
export function inviteCodeFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})/);
  return match?.[1] ?? null;
}

/**
 * YouTube promo visitors get that promotion's invite; otherwise the link's
 * own `src` invite; otherwise `default`; otherwise the site fallback.
 */
export function selectDiscordInvite(input: {
  invites: DiscordInvites;
  src: string;
  utmContent: string | null;
  fallbackCode: string | null;
}): string | null {
  const { invites, src, utmContent } = input;
  if (utmContent === "horizontal" || utmContent === "short") {
    const promo = invites[`yt_${utmContent}`];
    if (promo) return promo;
  }
  if (src !== "unknown" && invites[src]) return invites[src];
  return invites.default ?? input.fallbackCode;
}

// --- Purchases ---

/**
 * A paid provider order qualifies for `vip_purchase`; manual and ₹0 grants
 * never do.
 */
export function isTrackablePurchase(payment: {
  amount: number;
  provider?: string | null;
  razorpayPaymentId?: string | null;
  status?: string | null;
}): boolean {
  if (!Number.isFinite(payment.amount) || payment.amount <= 0) return false;
  if (payment.provider !== "razorpay" && payment.provider !== "payu" && payment.provider != null) {
    return false;
  }
  if (!payment.razorpayPaymentId) return false;
  return true;
}

/** Idempotency key: one `vip_purchase` per order, one first join per user. */
export function onceKeyFor(event: TrackEvent, id: string): string | null {
  if (event === "vip_purchase") return `vip_purchase:${id}`;
  if (event === "server_first_join") return `server_first_join:${id}`;
  return null;
}

// --- First server join ---

/**
 * A first join counts only when the player's first-ever WallBang session
 * started at or after they arrived on the website (first campaign touch, or
 * account creation for organic sign-ups). Small clock-skew tolerance.
 */
export function isFirstJoinAfterAttribution(
  attribution: {
    first: { ts: string } | null;
    captured_at: string;
  },
  firstSeenAt: Date,
  toleranceMs = 60_000,
): boolean {
  const anchor = Date.parse(attribution.first?.ts ?? attribution.captured_at);
  if (Number.isNaN(anchor)) return false;
  return firstSeenAt.getTime() + toleranceMs >= anchor;
}
