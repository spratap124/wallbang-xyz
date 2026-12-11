import { getSession } from "@/lib/auth/session";
import { isMongoConfigured } from "@/lib/mongo";
import { rateLimit } from "@/lib/rate-limit";
import { clientIpFrom, recordTrackEvent } from "@/lib/tracking/events";
import {
  RecentEventFilter,
  TRACK_BODY_MAX_BYTES,
  TRACK_RATE_LIMIT,
  TRACK_RATE_WINDOW_MS,
  dedupeKey,
  parseClientEventBody,
} from "@/lib/tracking/logic";
import { readRequestTracking } from "@/lib/tracking/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const recent = new RecentEventFilter();

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/**
 * First-party event beacon. Accepts only client events, attaches attribution
 * from cookies server-side, and always answers 204 for accepted-or-ignored
 * events so the browser never retries or surfaces errors.
 */
export async function POST(request: Request): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > TRACK_BODY_MAX_BYTES) {
    return new Response(null, { status: 413 });
  }

  const raw = await request.text();
  const parsed = parseClientEventBody(raw);
  if (!parsed.ok) {
    return new Response(null, { status: parsed.status });
  }

  const ctx = await readRequestTracking();

  // Bots (Googlebot, AdsBot, Lighthouse, headless browsers…) are dropped.
  if (ctx.uaClass === "bot") return noContent();

  const rateKey = `track:${ctx.ipHash ?? clientIpFrom(request.headers) ?? "unknown"}`;
  if (!rateLimit(rateKey, TRACK_RATE_LIMIT, TRACK_RATE_WINDOW_MS).ok) {
    return new Response(null, { status: 429 });
  }

  const { event, props } = parsed.value;
  if (recent.isDuplicate(dedupeKey(ctx.sid, event, props))) {
    return noContent();
  }

  if (!isMongoConfigured()) return noContent();

  const user = await getSession().catch(() => null);
  await recordTrackEvent({
    event,
    props,
    sid: ctx.sid,
    userId: user?.id ?? null,
    attribution: ctx.attribution,
    uaClass: ctx.uaClass,
    ipHash: ctx.ipHash,
  });

  return noContent();
}
