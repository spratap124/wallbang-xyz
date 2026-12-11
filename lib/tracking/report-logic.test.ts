import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ORGANIC_BUCKET,
  buildComparison,
  buildMetricRows,
  listDayKeys,
  metricRowsToCsv,
  parseReportFilters,
  totalRow,
  type EventFact,
} from "@/lib/tracking/report-logic";

const fact = (key: string, event: EventFact["event"], extra: Partial<EventFact> = {}): EventFact => ({
  key,
  event,
  count: 0,
  uniqueSids: 0,
  newSignins: 0,
  revenue: 0,
  ...extra,
});

describe("parseReportFilters", () => {
  it("defaults to the last 14 days and the holiday campaign", () => {
    assert.deepEqual(parseReportFilters({}, "2026-12-20"), {
      from: "2026-12-07",
      to: "2026-12-20",
      campaign: "holiday",
      group: "content",
    });
  });

  it("accepts explicit ranges, swaps reversed dates and rejects junk", () => {
    const parsed = parseReportFilters(
      { from: "2027-01-04", to: "2026-12-24", campaign: "Holiday", group: "day" },
      "2026-12-20",
    );
    assert.deepEqual(parsed, { from: "2026-12-24", to: "2027-01-04", campaign: "holiday", group: "day" });
    const junk = parseReportFilters({ from: "nope", campaign: "<x>" }, "2026-12-20");
    assert.equal(junk.from, "2026-12-07");
    assert.equal(junk.campaign, "holiday");
  });

  it("lists days across a year boundary", () => {
    assert.equal(listDayKeys("2026-12-24", "2027-01-04").length, 12);
  });
});

describe("buildMetricRows", () => {
  const facts: EventFact[] = [
    fact("horizontal", "landing_view", { count: 30, uniqueSids: 20 }),
    fact("horizontal", "server_connect", { count: 12, uniqueSids: 5 }),
    fact("horizontal", "steam_signin", { count: 4, newSignins: 3 }),
    fact("horizontal", "server_first_join", { count: 2 }),
    fact("horizontal", "vip_purchase", { count: 1, revenue: 199 }),
    fact("short", "landing_view", { count: 10, uniqueSids: 10 }),
    fact(ORGANIC_BUCKET, "discord_click", { count: 7 }),
  ];

  it("maps events to metrics and computes rates", () => {
    const rows = buildMetricRows(facts, { group: "content" });
    assert.deepEqual(
      rows.map((row) => row.key),
      ["horizontal", "short", ORGANIC_BUCKET],
    );
    const horizontal = rows[0]!;
    assert.equal(horizontal.landingViews, 20);
    assert.equal(horizontal.connects, 5);
    assert.equal(horizontal.newSignins, 3);
    assert.equal(horizontal.firstJoins, 2);
    assert.equal(horizontal.revenue, 199);
    assert.equal(horizontal.connectRate, 0.25);
    assert.equal(horizontal.purchaseRate, 0.05);
    assert.equal(rows[2]!.connectRate, null);
  });

  it("always shows horizontal, short and organic rows", () => {
    assert.deepEqual(
      buildMetricRows([], { group: "content" }).map((row) => row.key),
      ["horizontal", "short", ORGANIC_BUCKET],
    );
  });

  it("fills every day in range", () => {
    const rows = buildMetricRows([fact("2026-12-25", "vip_purchase", { count: 2, revenue: 400 })], {
      group: "day",
      dayKeys: ["2026-12-24", "2026-12-25", "2026-12-26"],
    });
    assert.deepEqual(rows.map((row) => row.purchases), [0, 2, 0]);
  });
});

describe("comparison and CSV", () => {
  it("compares per-day counts and direct rates", () => {
    const baseline = totalRow([fact("all", "landing_view", { uniqueSids: 70 })]);
    const campaign = totalRow([
      fact("all", "landing_view", { uniqueSids: 240 }),
      fact("all", "server_connect", { uniqueSids: 24 }),
    ]);
    const rows = buildComparison(baseline, 7, campaign, 12);
    const landing = rows.find((row) => row.label.startsWith("Landing"))!;
    assert.equal(landing.baselinePerDay, 10);
    assert.equal(landing.campaignPerDay, 20);
    assert.equal(landing.change, 1);
    const connects = rows.find((row) => row.label.startsWith("Connect clicks"))!;
    assert.equal(connects.change, null);
  });

  it("exports aggregates only, with a header row", () => {
    const rows = buildMetricRows(
      [fact("horizontal", "landing_view", { uniqueSids: 4 }), fact("=cmd", "discord_click", { count: 1 })],
      { group: "content" },
    );
    const csv = metricRowsToCsv(rows, {
      from: "2026-12-24",
      to: "2027-01-04",
      campaign: "holiday",
      group: "content",
    });
    const lines = csv.trim().split("\n");
    assert.ok(lines[0]!.startsWith("utm_content,landingViews,connects"));
    assert.ok(lines.some((line) => line.startsWith("horizontal,4,")));
    assert.ok(lines.some((line) => line.startsWith("'=cmd,")), "formula injection neutralized");
    assert.ok(!/user|steam|sid/i.test(csv));
  });
});
