import "server-only";

import type { Collection, Filter } from "mongodb";

import { getDb } from "@/lib/mongo";
import {
  fetchSteamPlayerSummary,
  type SteamPlayerSummary,
} from "@/lib/auth/steam-api";
import type { UserAttribution } from "@/lib/attribution";
import type { AuthUser } from "@/types/auth";
import type { RoleCode } from "@/types/permissions";

const COLLECTION = "users";

export type UserDoc = {
  _id: string;
  steamId: string;
  personaName: string;
  avatarUrl: string;
  profileUrl: string;
  /** Discord snowflake when the player has linked Discord for the launch offer. */
  discordUserId?: string | null;
  discordUsername?: string | null;
  discordLinkedAt?: Date | null;
  /** Denormalized highest active role for display. */
  role: RoleCode;
  /** Admin-set CS2 chat prefix. Null/absent = role default. */
  chatTag?: string | null;
  /** Admin-set CS2 scoreboard clan. Null/absent = role default. */
  nameTag?: string | null;
  /**
   * Campaign attribution captured once, on first sign-in (no raw click ids).
   * Internal only: never exposed publicly or sent to third parties.
   */
  attribution?: UserAttribution | null;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date;
};

let indexesReady: Promise<void> | null = null;

async function users(): Promise<Collection<UserDoc>> {
  const db = await getDb();
  return db.collection<UserDoc>(COLLECTION);
}

async function ensureIndexes(): Promise<void> {
  if (!indexesReady) {
    indexesReady = (async () => {
      const col = await users();
      await col.createIndex({ steamId: 1 }, { unique: true });
      await col.createIndex({ personaName: 1 });
      await col.createIndex(
        { discordUserId: 1 },
        {
          unique: true,
          // partialFilterExpression alone — MongoDB rejects sparse + partial together.
          partialFilterExpression: {
            discordUserId: { $type: "string" },
          },
        },
      );
    })().catch((err) => {
      indexesReady = null;
      throw err;
    });
  }
  return indexesReady;
}

export function toAuthUser(doc: UserDoc): AuthUser {
  return {
    id: doc._id,
    steamId: doc.steamId,
    personaName: doc.personaName,
    avatarUrl: doc.avatarUrl,
    profileUrl: doc.profileUrl,
  };
}

export async function findUserById(id: string): Promise<UserDoc | null> {
  await ensureIndexes();
  const col = await users();
  return col.findOne({ _id: id });
}

export async function findUserBySteamId(
  steamId: string,
): Promise<UserDoc | null> {
  await ensureIndexes();
  const col = await users();
  return col.findOne({ steamId });
}

export async function findUserByDiscordUserId(
  discordUserId: string,
): Promise<UserDoc | null> {
  await ensureIndexes();
  const col = await users();
  return col.findOne({ discordUserId });
}

/**
 * Link a Discord identity to a Steam user.
 * Fails if this Discord account is already linked to a different WallBang user.
 */
export async function linkDiscordAccount(input: {
  userId: string;
  discordUserId: string;
  discordUsername: string;
}): Promise<UserDoc> {
  await ensureIndexes();
  const col = await users();
  const now = new Date();

  const existing = await col.findOne({
    discordUserId: input.discordUserId,
  });
  if (existing && existing._id !== input.userId) {
    throw new Error(
      "That Discord account is already linked to another WallBang user.",
    );
  }

  const result = await col.findOneAndUpdate(
    { _id: input.userId },
    {
      $set: {
        discordUserId: input.discordUserId,
        discordUsername: input.discordUsername,
        discordLinkedAt: now,
        updatedAt: now,
      },
    },
    { returnDocument: "after" },
  );

  if (!result) {
    throw new Error("User not found.");
  }
  return result;
}

/** Remove the Discord identity linked to a WallBang user account. */
export async function unlinkDiscordAccount(userId: string): Promise<boolean> {
  await ensureIndexes();
  const col = await users();
  const result = await col.updateOne(
    { _id: userId },
    {
      $unset: {
        discordUserId: "",
        discordUsername: "",
        discordLinkedAt: "",
      },
      $set: { updatedAt: new Date() },
    },
  );
  return result.matchedCount > 0;
}

export async function findUsersBySteamIds(
  steamIds: string[],
): Promise<UserDoc[]> {
  const ids = [...new Set(steamIds.filter(Boolean))];
  if (ids.length === 0) return [];
  await ensureIndexes();
  const col = await users();
  return col.find({ steamId: { $in: ids } }).toArray();
}

/** Return only linked Discord IDs for the supplied registered WallBang users. */
export async function findDiscordUserIdsByUserIds(
  ids: string[],
): Promise<string[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  await ensureIndexes();
  const col = await users();
  const docs = await col
    .find(
      { _id: { $in: uniqueIds }, discordUserId: { $type: "string" } },
      { projection: { _id: 0, discordUserId: 1 } },
    )
    .toArray();
  return docs.flatMap((doc) =>
    typeof doc.discordUserId === "string" ? [doc.discordUserId] : [],
  );
}

export async function findUsersByIds(
  ids: string[],
): Promise<Array<Pick<UserDoc, "_id" | "personaName" | "avatarUrl">>> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  await ensureIndexes();
  const col = await users();
  return col
    .find({ _id: { $in: uniqueIds } }, { projection: { _id: 1, personaName: 1, avatarUrl: 1 } })
    .toArray();
}

export async function updateUserDisplayRole(
  userId: string,
  role: RoleCode,
): Promise<void> {
  await ensureIndexes();
  const col = await users();
  await col.updateOne(
    { _id: userId },
    { $set: { role, updatedAt: new Date() } },
  );
}

export async function updateUserDisplayTags(
  userId: string,
  tags: { chatTag: string | null; nameTag: string | null },
): Promise<UserDoc> {
  await ensureIndexes();
  const col = await users();
  const result = await col.findOneAndUpdate(
    { _id: userId },
    {
      $set: {
        chatTag: tags.chatTag,
        nameTag: tags.nameTag,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  if (!result) {
    throw new Error("User not found.");
  }
  return result;
}

export async function searchUsers(
  query: string,
  options: { skip?: number; limit?: number; role?: RoleCode; userIds?: string[] } = {},
): Promise<{ users: UserDoc[]; hasMore: boolean }> {
  await ensureIndexes();
  const col = await users();
  const q = query.trim();
  if (!q) return { users: [], hasMore: false };

  const filter: Filter<UserDoc> = /^\d{17}$/.test(q)
    ? { steamId: q }
    : {
        $or: [
          { steamId: { $regex: q, $options: "i" } },
          { personaName: { $regex: q, $options: "i" } },
        ],
      };
  if (options.role) filter.role = options.role;
  if (options.userIds) {
    if (options.userIds.length === 0) return { users: [], hasMore: false };
    filter._id = { $in: options.userIds };
  }

  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const skip = Math.max(options.skip ?? 0, 0);
  const docs = await col.find(filter).sort({ lastLoginAt: -1 }).skip(skip).limit(limit + 1).toArray();
  return { users: docs.slice(0, limit), hasMore: docs.length > limit };
}

/** List users for admin directory (newest login first). */
export async function listUsers(
  options: { skip?: number; limit?: number; role?: RoleCode; userIds?: string[] } = {},
): Promise<{ users: UserDoc[]; hasMore: boolean; total: number }> {
  await ensureIndexes();
  const col = await users();
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const skip = Math.max(options.skip ?? 0, 0);
  const filter: Filter<UserDoc> = {};
  if (options.role) filter.role = options.role;
  if (options.userIds) {
    if (options.userIds.length === 0) return { users: [], hasMore: false, total: 0 };
    filter._id = { $in: options.userIds };
  }
  const [docs, total] = await Promise.all([
    col.find(filter).sort({ lastLoginAt: -1 }).skip(skip).limit(limit + 1).toArray(),
    col.countDocuments(filter),
  ]);
  return { users: docs.slice(0, limit), hasMore: docs.length > limit, total };
}

function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code: unknown }).code === 11000,
  );
}

/**
 * Find a website user by SteamID, or create one from the Steam profile.
 * Used so admins can grant roles to players who have not signed in yet.
 */
export async function ensureUserFromSteamId(steamId: string): Promise<UserDoc> {
  const existing = await findUserBySteamId(steamId);
  if (existing) return existing;

  const profile = await fetchSteamPlayerSummary(steamId);

  await ensureIndexes();
  const col = await users();
  const raced = await col.findOne({ steamId: profile.steamId });
  if (raced) return raced;

  const now = new Date();
  const doc: UserDoc = {
    _id: crypto.randomUUID(),
    steamId: profile.steamId,
    personaName: profile.personaName,
    avatarUrl: profile.avatarUrl,
    profileUrl: profile.profileUrl,
    role: "USER",
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };

  try {
    await col.insertOne(doc);
    return doc;
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const after = await col.findOne({ steamId: profile.steamId });
      if (after) return after;
    }
    throw err;
  }
}

/** Create or refresh a Steam-linked account after successful OpenID. */
export async function upsertSteamUser(
  profile: SteamPlayerSummary,
): Promise<AuthUser> {
  return (await upsertSteamUserWithStatus(profile)).user;
}

/** Like `upsertSteamUser`, also reporting whether the account was just created. */
export async function upsertSteamUserWithStatus(
  profile: SteamPlayerSummary,
): Promise<{ user: AuthUser; isNew: boolean }> {
  await ensureIndexes();
  const col = await users();
  const now = new Date();

  const existing = await col.findOne({ steamId: profile.steamId });

  if (existing) {
    const updated: UserDoc = {
      ...existing,
      personaName: profile.personaName,
      avatarUrl: profile.avatarUrl,
      profileUrl: profile.profileUrl,
      role: existing.role ?? "USER",
      updatedAt: now,
      lastLoginAt: now,
    };
    await col.replaceOne({ _id: existing._id }, updated);
    return { user: toAuthUser(updated), isNew: false };
  }

  const doc: UserDoc = {
    _id: crypto.randomUUID(),
    steamId: profile.steamId,
    personaName: profile.personaName,
    avatarUrl: profile.avatarUrl,
    profileUrl: profile.profileUrl,
    role: "USER",
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };

  try {
    await col.insertOne(doc);
  } catch (err) {
    // Concurrent first sign-in: the other request created the account.
    const raced =
      typeof err === "object" && err !== null && (err as { code?: unknown }).code === 11000
        ? await col.findOne({ steamId: profile.steamId })
        : null;
    if (!raced) throw err;
    return { user: toAuthUser(raced), isNew: false };
  }
  return { user: toAuthUser(doc), isNew: true };
}

/**
 * Store first-sign-in attribution once. Never overwrites an existing value.
 * Organic sign-ups get `{ first: null, last: null }` so they count as
 * "(organic/none)" for first-join reporting.
 */
export async function setUserAttributionOnce(
  userId: string,
  attribution: UserAttribution,
): Promise<void> {
  const col = await users();
  await col.updateOne(
    {
      _id: userId,
      $or: [{ attribution: { $exists: false } }, { attribution: null }],
    },
    { $set: { attribution } },
  );
}

export async function findUserAttributionBySteamId(
  steamId: string,
): Promise<{ userId: string; attribution: UserAttribution } | null> {
  const col = await users();
  const doc = await col.findOne(
    { steamId, attribution: { $type: "object" } },
    { projection: { _id: 1, attribution: 1 } },
  );
  if (!doc?.attribution) return null;
  return { userId: doc._id, attribution: doc.attribution };
}
