import "server-only";

import { createHash } from "node:crypto";

import type { Collection } from "mongodb";

import { getDb, isMongoConfigured } from "@/lib/mongo";
import {
  buildTrackEventDoc,
  insertTrackEvent,
  type RecordEventInput,
  type RecordOutcome,
  type TrackEventDoc,
} from "@/lib/tracking/doc";
import {
  TRACK_RETENTION_DAYS,
  onceKeyFor,
  saltDay,
  type TrackEvent,
} from "@/lib/tracking/logic";

export type { RecordEventInput, RecordOutcome, TrackEventDoc, TrackEventProps } from "@/lib/tracking/doc";

export const TRACK_EVENTS_COLLECTION = "track_events";

export async function trackEventsCollection(): Promise<Collection<TrackEventDoc>> {
  const db = await getDb();
  return db.collection<TrackEventDoc>(TRACK_EVENTS_COLLECTION);
}

let indexesReady: Promise<void> | null = null;

export function ensureTrackEventIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = await trackEventsCollection();
      await Promise.all([
        col.createIndex({ event: 1, ts: 1 }),
        col.createIndex({ utm_content: 1, ts: 1 }),
        col.createIndex({ user_id: 1 }),
        // Retention: Mongo deletes rows 180 days after `ts`.
        col.createIndex(
          { ts: 1 },
          {
            name: "ts_ttl",
            expireAfterSeconds: TRACK_RETENTION_DAYS * 24 * 60 * 60,
          },
        ),
        col.createIndex({ once_key: 1 }, { unique: true, sparse: true }),
      ]);
    })().catch((err) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

/** Client IP as forwarded by nginx. Used only to derive `ip_hash`. */
export function clientIpFrom(headers: Headers): string | null {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    null
  );
}

/** sha256(ip + TRACK_SALT + UTC day). Null when no salt or no IP. */
export function hashIp(ip: string | null, now = new Date()): string | null {
  const salt = process.env.TRACK_SALT?.trim();
  if (!ip || !salt) return null;
  return createHash("sha256").update(`${ip}|${salt}|${saltDay(now)}`).digest("hex");
}

/**
 * Record an event. Never throws: tracking must not break sign-in, checkout,
 * payment fulfillment or game-server heartbeats.
 */
export async function recordTrackEvent(input: RecordEventInput): Promise<RecordOutcome> {
  if (!isMongoConfigured()) return "skipped";
  try {
    await ensureTrackEventIndexes();
    const col = await trackEventsCollection();
    return await insertTrackEvent(col, buildTrackEventDoc(input));
  } catch (err) {
    console.warn("[tracking] failed to record event", {
      event: input.event,
      err: err instanceof Error ? err.message : String(err),
    });
    return "failed";
  }
}

/** True when a once-only event already exists (cheap pre-check). */
export async function hasOnceEvent(event: TrackEvent, id: string): Promise<boolean> {
  const key = onceKeyFor(event, id);
  if (!key || !isMongoConfigured()) return false;
  try {
    const col = await trackEventsCollection();
    return (await col.countDocuments({ once_key: key }, { limit: 1 })) > 0;
  } catch {
    return false;
  }
}
