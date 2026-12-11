import { NextResponse } from "next/server";

import { siteConfig } from "@/config/site";
import { getSession } from "@/lib/auth/session";
import { isMongoConfigured } from "@/lib/mongo";
import { recordTrackEvent } from "@/lib/tracking/events";
import {
  inviteCodeFromUrl,
  parseDiscordInvites,
  sanitizeDiscordSrc,
  selectDiscordInvite,
} from "@/lib/tracking/logic";
import { readRequestTracking } from "@/lib/tracking/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Trackable Discord link: `/go/discord?src=<location>`.
 *
 * Records `discord_click` server-side (works with ad blockers), then 302s to
 * the invite for the visitor's YouTube promotion, the link's `src`, or the
 * default invite from `DISCORD_INVITES`.
 */
export async function GET(request: Request): Promise<Response> {
  const src = sanitizeDiscordSrc(new URL(request.url).searchParams.get("src"));
  const ctx = await readRequestTracking();

  const code = selectDiscordInvite({
    invites: parseDiscordInvites(process.env.DISCORD_INVITES),
    src,
    utmContent: ctx.attribution?.last.utm_content ?? null,
    fallbackCode: inviteCodeFromUrl(siteConfig.discordUrl),
  });
  const destination = code ? `https://discord.gg/${code}` : siteConfig.discordUrl;

  if (isMongoConfigured()) {
    const user = await getSession().catch(() => null);
    await recordTrackEvent({
      event: "discord_click",
      props: { src },
      sid: ctx.sid,
      userId: user?.id ?? null,
      attribution: ctx.attribution,
      uaClass: ctx.uaClass,
      ipHash: ctx.ipHash,
    });
  }

  const response = NextResponse.redirect(destination, 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}
