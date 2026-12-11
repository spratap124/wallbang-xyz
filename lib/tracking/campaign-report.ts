import "server-only";

import type { Document } from "mongodb";

import { getUserPermissions } from "@/lib/permissions/service";
import { istDayBounds } from "@/lib/time/ist";
import { ensureTrackEventIndexes, trackEventsCollection } from "@/lib/tracking/events";
import {
  BASELINE_RANGE,
  CAMPAIGN_RANGE,
  NO_CONTENT_BUCKET,
  ORGANIC_BUCKET,
  OTHER_BUCKET,
  buildComparison,
  buildMetricRows,
  daysBetweenInclusive,
  listDayKeys,
  totalRow,
  type ComparisonRow,
  type EventFact,
  type MetricRow,
  type ReportFilters,
} from "@/lib/tracking/report-logic";
import type { RoleCode } from "@/types/permissions";

const CAMPAIGN_ADMIN_ROLES: RoleCode[] = ["ADMIN", "OWNER"];

/** Campaign reporting is limited to users holding the ADMIN or OWNER role. */
export async function isCampaignAdmin(userId: string): Promise<boolean> {
  const resolved = await getUserPermissions({ userId });
  return Boolean(resolved?.roles.some((role) => CAMPAIGN_ADMIN_ROLES.includes(role)));
}

const UNIQUE_SID_EVENTS = ["landing_view", "server_connect"];

function rangeMatch(from: string, to: string): Document {
  return {
    ts: { $gte: istDayBounds(from).start, $lt: istDayBounds(to).end },
    ua_class: { $ne: "bot" },
  };
}

function bucketExpression(campaign: string): Document {
  return {
    $switch: {
      branches: [
        {
          case: { $eq: ["$utm_campaign", campaign] },
          then: { $ifNull: ["$utm_content", NO_CONTENT_BUCKET] },
        },
        {
          case: { $eq: [{ $ifNull: ["$utm_source", null] }, null] },
          then: ORGANIC_BUCKET,
        },
      ],
      default: OTHER_BUCKET,
    },
  };
}

/** $group stages producing EventFact rows for a given key expression. */
function factStages(keyExpression: Document | string): Document[] {
  return [
    {
      $group: {
        _id: { key: keyExpression, event: "$event" },
        count: { $sum: 1 },
        sids: {
          $addToSet: {
            $cond: [{ $in: ["$event", UNIQUE_SID_EVENTS] }, "$sid", null],
          },
        },
        newSignins: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$event", "steam_signin"] }, { $eq: ["$props.is_new", true] }] },
              1,
              0,
            ],
          },
        },
        revenue: {
          $sum: {
            $cond: [{ $eq: ["$event", "vip_purchase"] }, { $ifNull: ["$props.value", 0] }, 0],
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        key: "$_id.key",
        event: "$_id.event",
        count: 1,
        newSignins: 1,
        revenue: 1,
        uniqueSids: {
          $size: { $filter: { input: "$sids", as: "s", cond: { $ne: ["$$s", null] } } },
        },
      },
    },
  ];
}

const DAY_EXPRESSION = {
  $dateToString: { format: "%Y-%m-%d", date: "$ts", timezone: "Asia/Kolkata" },
};

export type CampaignReport = {
  filters: ReportFilters;
  rows: MetricRow[];
  total: MetricRow;
  days: MetricRow[];
  comparison: {
    baseline: { from: string; to: string; days: number; total: MetricRow };
    campaign: { from: string; to: string; days: number; total: MetricRow };
    rows: ComparisonRow[];
  };
  generatedInMs: number;
};

export async function getCampaignReport(filters: ReportFilters): Promise<CampaignReport> {
  const startedAt = Date.now();
  await ensureTrackEventIndexes();
  const col = await trackEventsCollection();

  // Selected range: bucket rows, day rows and totals in one pass.
  const selectedPipeline: Document[] = [
    { $match: rangeMatch(filters.from, filters.to) },
    {
      $facet: {
        byBucket: factStages(bucketExpression(filters.campaign)),
        byDay: factStages(DAY_EXPRESSION),
        total: factStages("all"),
      },
    },
  ];

  const comparisonPipeline = (range: { from: string; to: string }): Document[] => [
    { $match: rangeMatch(range.from, range.to) },
    ...factStages("all"),
  ];

  const [selected, baselineFacts, campaignFacts] = await Promise.all([
    col
      .aggregate<{ byBucket: EventFact[]; byDay: EventFact[]; total: EventFact[] }>(
        selectedPipeline,
        { allowDiskUse: true },
      )
      .toArray(),
    col.aggregate<EventFact>(comparisonPipeline(BASELINE_RANGE)).toArray(),
    col.aggregate<EventFact>(comparisonPipeline(CAMPAIGN_RANGE)).toArray(),
  ]);

  const facets = selected[0] ?? { byBucket: [], byDay: [], total: [] };
  const dayKeys = listDayKeys(filters.from, filters.to);
  const days = buildMetricRows(facets.byDay, { group: "day", dayKeys });
  const rows =
    filters.group === "day" ? days : buildMetricRows(facets.byBucket, { group: "content" });

  const baselineDays = daysBetweenInclusive(BASELINE_RANGE.from, BASELINE_RANGE.to);
  const campaignDays = daysBetweenInclusive(CAMPAIGN_RANGE.from, CAMPAIGN_RANGE.to);
  const baselineTotal = totalRow(baselineFacts, "Baseline");
  const campaignTotal = totalRow(campaignFacts, "Campaign");

  return {
    filters,
    rows,
    total: totalRow(facets.total),
    days,
    comparison: {
      baseline: { ...BASELINE_RANGE, days: baselineDays, total: baselineTotal },
      campaign: { ...CAMPAIGN_RANGE, days: campaignDays, total: campaignTotal },
      rows: buildComparison(baselineTotal, baselineDays, campaignTotal, campaignDays),
    },
    generatedInMs: Date.now() - startedAt,
  };
}
