import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeAttribution, touchFromUrl } from "@/lib/attribution";
import { rateLimit } from "@/lib/rate-limit";
import { buildTrackEventDoc, insertTrackEvent } from "@/lib/tracking/doc";
import {
  RecentEventFilter,
  TRACK_RATE_LIMIT,
  TRACK_RATE_WINDOW_MS,
  classifyUserAgent,
  dedupeKey,
  inviteCodeFromUrl,
  isFirstJoinAfterAttribution,
  isTrackablePurchase,
  parseClientEventBody,
  parseDiscordInvites,
  sanitizeDiscordSrc,
  selectDiscordInvite,
} from "@/lib/tracking/logic";

const CHROME_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

describe("/api/t body validation", () => {
  it("accepts a client event with allow-listed props", () => {
    const result = parseClientEventBody(
      JSON.stringify({
        event: "server_connect",
        props: { server: "retake-1-mumbai", map: "de_mirage", location: "servers_page" },
      }),
    );
    assert.equal(result.ok, true);
  });

  it("defaults missing props to {}", () => {
    const result = parseClientEventBody(JSON.stringify({ event: "discord_click" }));
    assert.ok(result.ok);
    assert.deepEqual(result.value.props, {});
  });

  it("rejects server-only events", () => {
    for (const event of ["vip_purchase", "steam_signin", "server_first_join"]) {
      const result = parseClientEventBody(JSON.stringify({ event, props: {} }));
      assert.equal(result.ok, false, event);
    }
  });

  it("rejects unknown prop keys (no PII smuggling)", () => {
    const result = parseClientEventBody(
      JSON.stringify({ event: "server_connect", props: { email: "a@b.com" } }),
    );
    assert.equal(result.ok, false);
  });

  it("rejects free-text values outside the slug alphabet", () => {
    const result = parseClientEventBody(
      JSON.stringify({ event: "server_connect", props: { server: "Retake <1> Mumbai" } }),
    );
    assert.equal(result.ok, false);
  });

  it("rejects bodies over 2 KB with 413", () => {
    const result = parseClientEventBody(
      JSON.stringify({ event: "landing_view", props: { path: `/${"a".repeat(2100)}` } }),
    );
    assert.deepEqual(result, { ok: false, status: 413, reason: "too_large" });
  });

  it("rejects invalid JSON with 400", () => {
    const result = parseClientEventBody("{nope");
    assert.ok(!result.ok);
    assert.equal(result.status, 400);
  });
});

describe("rate limit (30/min per ip_hash)", () => {
  it("allows 30 events then blocks", () => {
    const key = `track:test-${Math.random()}`;
    for (let i = 0; i < TRACK_RATE_LIMIT; i += 1) {
      assert.equal(rateLimit(key, TRACK_RATE_LIMIT, TRACK_RATE_WINDOW_MS).ok, true);
    }
    assert.equal(rateLimit(key, TRACK_RATE_LIMIT, TRACK_RATE_WINDOW_MS).ok, false);
  });
});

describe("bot filter", () => {
  it("classifies crawlers and headless browsers as bots", () => {
    for (const ua of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse",
      "curl/8.4.0",
      "",
    ]) {
      assert.equal(classifyUserAgent(ua), "bot", ua);
    }
    assert.equal(classifyUserAgent(null), "bot");
  });

  it("classifies real browsers", () => {
    assert.equal(classifyUserAgent(CHROME_DESKTOP), "desktop");
    assert.equal(classifyUserAgent(CHROME_ANDROID), "mobile");
  });
});

describe("dedupe", () => {
  it("ignores an identical (sid, event, props) within 3 s", () => {
    const filter = new RecentEventFilter(3000);
    const key = dedupeKey("sid-1", "server_connect", { server: "a", location: "home" });
    assert.equal(filter.isDuplicate(key, 1000), false);
    assert.equal(filter.isDuplicate(key, 3999), true);
    assert.equal(filter.isDuplicate(key, 7000), false);
  });

  it("is insensitive to prop order but sensitive to values", () => {
    assert.equal(
      dedupeKey("s", "e", { a: 1, b: 2 }),
      dedupeKey("s", "e", { b: 2, a: 1 }),
    );
    assert.notEqual(dedupeKey("s", "e", { a: 1 }), dedupeKey("s", "e", { a: 2 }));
    assert.notEqual(dedupeKey("s1", "e", {}), dedupeKey("s2", "e", {}));
  });
});

describe("/go/discord invite selection", () => {
  const invites = parseDiscordInvites(
    JSON.stringify({
      default: "KY2dRw8Yh4",
      yt_horizontal: "wbHoriz01",
      yt_short: "wbShort01",
      pinned: "wbPinned1",
      bad: "https://evil.example/x",
    }),
  );

  it("drops malformed invite codes", () => {
    assert.equal(invites.bad, undefined);
    assert.deepEqual(parseDiscordInvites("not json"), {});
    assert.deepEqual(parseDiscordInvites(undefined), {});
  });

  it("uses the promotion invite for YouTube visitors", () => {
    assert.equal(
      selectDiscordInvite({ invites, src: "footer", utmContent: "horizontal", fallbackCode: null }),
      "wbHoriz01",
    );
    assert.equal(
      selectDiscordInvite({ invites, src: "footer", utmContent: "short", fallbackCode: null }),
      "wbShort01",
    );
  });

  it("falls back to src, then default, then the site invite", () => {
    assert.equal(
      selectDiscordInvite({ invites, src: "pinned", utmContent: null, fallbackCode: null }),
      "wbPinned1",
    );
    assert.equal(
      selectDiscordInvite({ invites, src: "hero", utmContent: "other", fallbackCode: null }),
      "KY2dRw8Yh4",
    );
    assert.equal(
      selectDiscordInvite({ invites: {}, src: "hero", utmContent: "short", fallbackCode: "site123" }),
      "site123",
    );
    assert.equal(
      selectDiscordInvite({
        invites: { default: "dflt1" },
        src: "hero",
        utmContent: "horizontal",
        fallbackCode: null,
      }),
      "dflt1",
    );
  });

  it("sanitizes src and parses invite URLs", () => {
    assert.equal(sanitizeDiscordSrc("Footer"), "footer");
    assert.equal(sanitizeDiscordSrc("<script>"), "unknown");
    assert.equal(sanitizeDiscordSrc(null), "unknown");
    assert.equal(inviteCodeFromUrl("https://discord.gg/KY2dRw8Yh4"), "KY2dRw8Yh4");
    assert.equal(inviteCodeFromUrl("https://discord.com/invite/abc-123"), "abc-123");
    assert.equal(inviteCodeFromUrl("https://example.com"), null);
  });
});

describe("vip_purchase", () => {
  it("records only real paid provider orders", () => {
    const paid = { amount: 19900, provider: "razorpay", razorpayPaymentId: "pay_1" };
    assert.equal(isTrackablePurchase(paid), true);
    assert.equal(isTrackablePurchase({ ...paid, provider: "payu" }), true);
    assert.equal(isTrackablePurchase({ ...paid, amount: 0 }), false);
    assert.equal(isTrackablePurchase({ ...paid, amount: -5 }), false);
    assert.equal(isTrackablePurchase({ ...paid, razorpayPaymentId: null }), false);
    assert.equal(isTrackablePurchase({ ...paid, provider: "manual" }), false);
  });

  it("is idempotent on order_id", async () => {
    const seen = new Set<string>();
    const fakeCollection = {
      insertOne: async (doc: { once_key?: string }) => {
        if (doc.once_key && seen.has(doc.once_key)) {
          throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        }
        if (doc.once_key) seen.add(doc.once_key);
        return { acknowledged: true, insertedId: "x" };
      },
    };
    const doc = () =>
      buildTrackEventDoc({
        event: "vip_purchase",
        props: { plan: "1m", duration_months: 1, value: 199, order_id: "order_1" },
        userId: "user-1",
        onceId: "order_1",
      });

    // @ts-expect-error minimal collection stub
    assert.equal(await insertTrackEvent(fakeCollection, doc()), "recorded");
    // @ts-expect-error minimal collection stub
    assert.equal(await insertTrackEvent(fakeCollection, doc()), "duplicate");
    assert.equal(doc().once_key, "vip_purchase:order_1");
  });

  it("takes attribution from last, falling back to first, plus first_utm_content", () => {
    const first = touchFromUrl(
      new URL("https://wallbang.xyz/?utm_source=youtube&utm_campaign=holiday&utm_content=horizontal"),
    )!;
    const last = touchFromUrl(
      new URL("https://wallbang.xyz/?utm_source=youtube&utm_campaign=holiday&utm_content=short"),
    )!;
    const built = buildTrackEventDoc({
      event: "vip_purchase",
      attribution: mergeAttribution(mergeAttribution(null, first), last),
    });
    assert.equal(built.utm_content, "short");
    assert.equal(built.first_utm_content, "horizontal");
    assert.equal(built.utm_campaign, "holiday");
    assert.equal("gclid" in built, false);
  });
});

describe("server_first_join eligibility", () => {
  const campaign = {
    first: { ts: "2026-12-24T10:00:00.000Z" },
    captured_at: "2026-12-26T10:00:00.000Z",
  };
  const organic = { first: null, captured_at: "2026-12-26T10:00:00.000Z" };

  it("counts players first seen after the first campaign touch", () => {
    assert.equal(isFirstJoinAfterAttribution(campaign, new Date("2026-12-25T09:00:00Z")), true);
    assert.equal(isFirstJoinAfterAttribution(campaign, new Date("2026-12-27T09:00:00Z")), true);
  });

  it("excludes players who had already played before arriving", () => {
    assert.equal(isFirstJoinAfterAttribution(campaign, new Date("2026-11-01T09:00:00Z")), false);
  });

  it("uses account creation for organic sign-ups", () => {
    assert.equal(isFirstJoinAfterAttribution(organic, new Date("2026-12-25T09:00:00Z")), false);
    assert.equal(isFirstJoinAfterAttribution(organic, new Date("2026-12-26T10:00:30Z")), true);
  });
});
