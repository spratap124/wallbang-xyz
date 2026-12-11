import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ATTRIBUTION_MAX_COOKIE_BYTES,
  decodeAttribution,
  encodeAttribution,
  mergeAttribution,
  reportingTouch,
  touchFromUrl,
  withoutClickIds,
} from "@/lib/attribution";

const HORIZONTAL =
  "https://wallbang.xyz/?utm_source=youtube&utm_medium=promo&utm_campaign=holiday&utm_content=horizontal";
const SHORT =
  "https://wallbang.xyz/servers?utm_source=youtube&utm_medium=promo&utm_campaign=holiday&utm_content=short&gclid=Cj0KCQabc_123-XYZ";

describe("touchFromUrl", () => {
  it("returns null without UTM params or click ids", () => {
    assert.equal(touchFromUrl(new URL("https://wallbang.xyz/servers?map=de_dust2")), null);
  });

  it("captures UTM fields and landing path", () => {
    const touch = touchFromUrl(new URL(HORIZONTAL), new Date("2026-12-24T10:00:00Z"));
    assert.ok(touch);
    assert.equal(touch.utm_source, "youtube");
    assert.equal(touch.utm_content, "horizontal");
    assert.equal(touch.utm_term, null);
    assert.equal(touch.has_click_id, false);
    assert.equal(touch.landing_path, "/");
    assert.equal(touch.ts, "2026-12-24T10:00:00.000Z");
  });

  it("records click ids", () => {
    const touch = touchFromUrl(new URL(SHORT));
    assert.ok(touch);
    assert.equal(touch.has_click_id, true);
    assert.equal(touch.gclid, "Cj0KCQabc_123-XYZ");
    assert.equal(touch.landing_path, "/servers");
  });

  it("treats a click id alone as a touch", () => {
    const touch = touchFromUrl(new URL("https://wallbang.xyz/?gbraid=0AAAA"));
    assert.ok(touch);
    assert.equal(touch.utm_source, null);
    assert.equal(touch.has_click_id, true);
  });

  it("strips characters outside the safe alphabet", () => {
    const touch = touchFromUrl(
      new URL("https://wallbang.xyz/?utm_source=You%3Cscript%3ETube&utm_term=a@b.com"),
    );
    assert.ok(touch);
    assert.equal(touch.utm_source, "youscripttube");
    assert.equal(touch.utm_term, "ab.com");
  });
});

describe("mergeAttribution", () => {
  it("never overwrites first and always updates last", () => {
    const one = touchFromUrl(new URL(HORIZONTAL), new Date("2026-12-24T10:00:00Z"))!;
    const two = touchFromUrl(new URL(SHORT), new Date("2026-12-25T10:00:00Z"))!;

    const initial = mergeAttribution(null, one);
    assert.deepEqual(initial.first, one);
    assert.deepEqual(initial.last, one);

    const merged = mergeAttribution(initial, two);
    assert.equal(merged.first.utm_content, "horizontal");
    assert.equal(merged.last.utm_content, "short");

    const third = mergeAttribution(merged, one);
    assert.equal(third.first.utm_content, "horizontal");
    assert.equal(third.first.ts, "2026-12-24T10:00:00.000Z");
    assert.equal(third.last.ts, "2026-12-24T10:00:00.000Z");
  });
});

describe("cookie encoding", () => {
  it("round-trips", () => {
    const touch = touchFromUrl(new URL(SHORT))!;
    const attribution = mergeAttribution(null, touch);
    assert.deepEqual(decodeAttribution(encodeAttribution(attribution)), attribution);
  });

  it("stays under the cookie size cap with maximal values", () => {
    const long = "x".repeat(300);
    const url = new URL(
      `https://wallbang.xyz/${"p".repeat(200)}?utm_source=${long}&utm_medium=${long}&utm_campaign=${long}&utm_content=${long}&utm_term=${long}&gclid=${long}`,
    );
    const touch = touchFromUrl(url)!;
    const encoded = encodeAttribution(mergeAttribution(null, touch));
    assert.ok(encoded.length <= ATTRIBUTION_MAX_COOKIE_BYTES, `length ${encoded.length}`);
    assert.ok(decodeAttribution(encoded));
  });

  it("rejects garbage and tampered values", () => {
    assert.equal(decodeAttribution(undefined), null);
    assert.equal(decodeAttribution("not-base64!!"), null);
    assert.equal(decodeAttribution(btoa(JSON.stringify({ first: {}, last: {} }))), null);
  });

  it("reports last, falling back to first", () => {
    const touch = touchFromUrl(new URL(HORIZONTAL))!;
    assert.equal(reportingTouch(mergeAttribution(null, touch))?.utm_content, "horizontal");
    assert.equal(reportingTouch(null), null);
  });

  it("can strip click ids", () => {
    const touch = touchFromUrl(new URL(SHORT))!;
    const stripped = withoutClickIds(mergeAttribution(null, touch));
    assert.equal(stripped.first.gclid, undefined);
    assert.equal(stripped.last.gclid, undefined);
    assert.equal(stripped.last.has_click_id, true);
  });
});
