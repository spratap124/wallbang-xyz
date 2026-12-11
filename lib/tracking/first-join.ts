import "server-only";

import { findUserAttributionBySteamId } from "@/lib/auth/users";
import { getPlayerFirstSeenAt } from "@/lib/profile/session-stats";
import { hasOnceEvent, recordTrackEvent } from "@/lib/tracking/events";
import { isFirstJoinAfterAttribution } from "@/lib/tracking/logic";

/**
 * Records `server_first_join` the first time a website user with stored
 * attribution plays on a WallBang server, provided they had not played before
 * arriving on the site. Matching uses the SteamID already in our database;
 * the SteamID is never written to the event. Idempotent per user. Never
 * throws (runs inside the game-server presence heartbeat).
 */
export async function recordServerFirstJoin(input: {
  steamId: string;
  serverId: string;
  map: string | null;
  joinedAt: Date;
}): Promise<void> {
  try {
    const found = await findUserAttributionBySteamId(input.steamId);
    if (!found) return;
    if (await hasOnceEvent("server_first_join", found.userId)) return;

    const firstSeenAt = (await getPlayerFirstSeenAt(input.steamId)) ?? input.joinedAt;
    if (!isFirstJoinAfterAttribution(found.attribution, firstSeenAt)) return;

    const { first, last } = found.attribution;
    const map = input.map && /^[A-Za-z0-9_.\-]{1,64}$/.test(input.map) ? input.map : null;
    await recordTrackEvent({
      event: "server_first_join",
      userId: found.userId,
      attribution: first && last ? { first, last } : null,
      props: { server: input.serverId, ...(map ? { map } : {}) },
      uaClass: null,
      onceId: found.userId,
      now: input.joinedAt,
    });
  } catch (err) {
    console.warn("[tracking] server_first_join failed", {
      err: err instanceof Error ? err.message : String(err),
    });
  }
}
