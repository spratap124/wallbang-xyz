import { NextResponse } from "next/server";

import { featureFlags } from "@/config/features.flags";
import {
  authConfig,
  getSiteUrl,
  isSteamAuthConfigured,
} from "@/lib/auth/config";
import {
  createSessionToken,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { fetchSteamPlayerSummary } from "@/lib/auth/steam-api";
import {
  sanitizeReturnTo,
  verifySteamOpenIdAssertion,
} from "@/lib/auth/steam-openid";
import { userAttributionFrom } from "@/lib/attribution";
import {
  setUserAttributionOnce,
  upsertSteamUserWithStatus,
} from "@/lib/auth/users";
import { isMongoConfigured } from "@/lib/mongo";
import { announceLaunchGiveawayGrant } from "@/lib/discord/giveaway-announce";
import {
  onUserAuthenticated,
  processLaunchGiveaway,
} from "@/lib/permissions/service";
import { ensurePlayerDomain } from "@/lib/profile";
import { rateLimit } from "@/lib/rate-limit";
import { recordTrackEvent } from "@/lib/tracking/events";
import { readRequestTracking } from "@/lib/tracking/request";

function redirectWithError(code: string): NextResponse {
  const url = new URL("/", getSiteUrl());
  url.searchParams.set("authError", code);
  return NextResponse.redirect(url);
}

export async function GET(request: Request): Promise<Response> {
  if (!featureFlags.steamAuth || !isSteamAuthConfigured()) {
    return redirectWithError("unavailable");
  }

  if (!isMongoConfigured()) {
    return redirectWithError("database");
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const limited = rateLimit(`steam-callback:${ip}`, 30, 60_000);
  if (!limited.ok) {
    return redirectWithError("rate_limit");
  }

  const { searchParams } = new URL(request.url);
  const returnTo = sanitizeReturnTo(searchParams.get("returnTo"));

  try {
    const steamId = await verifySteamOpenIdAssertion(searchParams);
    const profile = await fetchSteamPlayerSummary(steamId);
    const { user, isNew } = await upsertSteamUserWithStatus(profile);
    await recordSteamSignin(user.id, isNew);
    await onUserAuthenticated(user);
    await ensurePlayerDomain(user);

    try {
      const giveaway = await processLaunchGiveaway({ steamId: user.steamId });
      if (giveaway.status === "granted") {
        void announceLaunchGiveawayGrant(giveaway).catch((err) => {
          console.error("[steam/callback] Discord announcement failed", err);
        });
      }
    } catch (err) {
      console.error("[steam/callback] launch giveaway failed", err);
    }

    const token = await createSessionToken(user);

    const redirectUrl = new URL(returnTo, getSiteUrl());
    if (
      returnTo === "/offers" ||
      returnTo.startsWith("/offers?") ||
      returnTo === "/offer" ||
      returnTo.startsWith("/offer?")
    ) {
      redirectUrl.pathname = "/offers";
    }
    const response = NextResponse.redirect(redirectUrl);
    response.cookies.set(
      authConfig.sessionCookie,
      token,
      sessionCookieOptions(),
    );
    return response;
  } catch (err) {
    console.error("[steam/callback]", err);
    return redirectWithError("failed");
  }
}

/** `steam_signin` event plus once-only user attribution. Never throws. */
async function recordSteamSignin(userId: string, isNew: boolean): Promise<void> {
  try {
    const ctx = await readRequestTracking();
    if (isNew) {
      await setUserAttributionOnce(userId, userAttributionFrom(ctx.attribution));
    }
    await recordTrackEvent({
      event: "steam_signin",
      props: { is_new: isNew },
      sid: ctx.sid,
      userId,
      attribution: ctx.attribution,
      uaClass: ctx.uaClass,
      ipHash: ctx.ipHash,
    });
  } catch (err) {
    console.warn("[steam/callback] sign-in tracking failed", err);
  }
}
