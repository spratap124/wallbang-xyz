/**
 * Pure track_events document builder and insert helper (no server-only
 * import, so unit tests can exercise them).
 */

import type { Collection, Document } from "mongodb";

import type { Attribution } from "@/lib/attribution";
import {
  attributionColumns,
  classifyUserAgent,
  onceKeyFor,
  type TrackEvent,
  type UaClass,
} from "@/lib/tracking/logic";

export type TrackEventProps = Record<string, string | number | boolean | null>;

export type TrackEventDoc = {
  /** Server time. */
  ts: Date;
  event: TrackEvent;
  /** Anonymous `wb_sid`; null for server-to-server events. */
  sid: string | null;
  /** Internal users._id, only when known. Never leaves our database. */
  user_id: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  first_utm_content: string | null;
  landing_path: string | null;
  props: TrackEventProps;
  ua_class: UaClass | null;
  /** sha256(ip + daily salt); dedupe/rate-limit only, never displayed. */
  ip_hash: string | null;
  /** Idempotency key for once-only events (unique, sparse). */
  once_key?: string;
};

export type RecordEventInput = {
  event: TrackEvent;
  props?: TrackEventProps;
  sid?: string | null;
  userId?: string | null;
  attribution?: Attribution | null;
  userAgent?: string | null;
  /** Server-side events without a browser request have no UA class. */
  uaClass?: UaClass | null;
  ipHash?: string | null;
  /** For once-only events: order id (vip_purchase) or user id (server_first_join). */
  onceId?: string;
  now?: Date;
};

export function buildTrackEventDoc(input: RecordEventInput): TrackEventDoc {
  const doc: TrackEventDoc = {
    ts: input.now ?? new Date(),
    event: input.event,
    sid: input.sid ?? null,
    user_id: input.userId ?? null,
    ...attributionColumns(input.attribution ?? null),
    props: input.props ?? {},
    ua_class:
      input.uaClass !== undefined
        ? input.uaClass
        : input.userAgent !== undefined
          ? classifyUserAgent(input.userAgent)
          : null,
    ip_hash: input.ipHash ?? null,
  };
  const onceKey = input.onceId ? onceKeyFor(input.event, input.onceId) : null;
  if (onceKey) doc.once_key = onceKey;
  return doc;
}

type InsertTarget = Pick<Collection<TrackEventDoc>, "insertOne">;

export type RecordOutcome = "recorded" | "duplicate" | "skipped" | "failed";

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  );
}

/** Insert one event; a once-only duplicate is reported, not thrown. */
export async function insertTrackEvent(
  target: InsertTarget,
  doc: TrackEventDoc,
): Promise<RecordOutcome> {
  try {
    await target.insertOne(doc as TrackEventDoc & Document);
    return "recorded";
  } catch (err) {
    if (isDuplicateKeyError(err)) return "duplicate";
    throw err;
  }
}

