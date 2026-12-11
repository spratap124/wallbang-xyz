import { NextResponse, type NextRequest } from "next/server";

import {
  ATTRIBUTION_COOKIE,
  SESSION_ID_COOKIE,
  attributionCookieOptions,
  decodeAttribution,
  encodeAttribution,
  isValidSessionId,
  mergeAttribution,
  sessionIdCookieOptions,
  touchFromUrl,
} from "@/lib/attribution";

/**
 * Sets the first-party attribution (`wb_attr`) and anonymous visit id
 * (`wb_sid`) cookies before any JavaScript runs, so tracking survives script
 * blockers. URLs are passed through untouched. Updated cookies are also
 * written onto the forwarded request so route handlers in this same request
 * (e.g. `/go/discord` as a first hit) see them.
 */
export function middleware(request: NextRequest) {
  const secure = process.env.NODE_ENV === "production";

  const existingSid = request.cookies.get(SESSION_ID_COOKIE)?.value;
  const sid = isValidSessionId(existingSid) ? existingSid : crypto.randomUUID();

  const touch = touchFromUrl(request.nextUrl);
  let encodedAttribution: string | null = null;
  if (touch) {
    const existing = decodeAttribution(request.cookies.get(ATTRIBUTION_COOKIE)?.value);
    encodedAttribution = encodeAttribution(mergeAttribution(existing, touch));
  }

  request.cookies.set(SESSION_ID_COOKIE, sid);
  if (encodedAttribution) {
    request.cookies.set(ATTRIBUTION_COOKIE, encodedAttribution);
  }

  const response = NextResponse.next({
    request: { headers: new Headers(request.headers) },
  });

  // Rolling 30-minute expiry: refreshed on every visitor request.
  response.cookies.set(SESSION_ID_COOKIE, sid, sessionIdCookieOptions(secure));
  if (encodedAttribution) {
    response.cookies.set(
      ATTRIBUTION_COOKIE,
      encodedAttribution,
      attributionCookieOptions(secure),
    );
  }
  return response;
}

export const config = {
  matcher: [
    /*
     * Visitor-facing requests only. Skip build assets, files with an
     * extension, and server-to-server APIs (game plugin, payment webhooks,
     * health checks) that never carry browser cookies.
     */
    "/((?!_next/static|_next/image|api/v1|api/webhooks|api/razorpay|api/health|.*\\.[A-Za-z0-9]+$).*)",
  ],
};
