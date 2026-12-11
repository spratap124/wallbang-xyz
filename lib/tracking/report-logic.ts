/**
 * Pure campaign-report helpers: filter parsing, metric rows, comparison and
 * CSV. Aggregation itself lives in `campaign-report.ts`.
 */

import type { TrackEvent } from "@/lib/tracking/logic";

export const BASELINE_RANGE = { from: "2026-12-17", to: "2026-12-23" } as const;
export const CAMPAIGN_RANGE = { from: "2026-12-24", to: "2027-01-04" } as const;
export const DEFAULT_CAMPAIGN = "holiday";
export const DEFAULT_RANGE_DAYS = 14;
export const MAX_RANGE_DAYS = 400;

export const ORGANIC_BUCKET = "(organic/none)";
export const NO_CONTENT_BUCKET = "(none)";
export const OTHER_BUCKET = "(other campaigns)";

export type ReportGrouping = "content" | "day";

export type ReportFilters = {
  from: string;
  to: string;
  campaign: string;
  group: ReportGrouping;
};

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function isDayKey(value: unknown): value is string {
  return typeof value === "string" && DAY_KEY.test(value) && !Number.isNaN(Date.parse(value));
}

export function addDays(dayKey: string, days: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetweenInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

export function listDayKeys(from: string, to: string): string[] {
  const count = daysBetweenInclusive(from, to);
  return Array.from({ length: Math.max(0, count) }, (_, i) => addDays(from, i));
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Parse page/CSV query params; anything invalid falls back to defaults. */
export function parseReportFilters(
  params: Record<string, string | string[] | undefined>,
  todayKey: string,
): ReportFilters {
  const defaultFrom = addDays(todayKey, -(DEFAULT_RANGE_DAYS - 1));
  let from = first(params.from);
  let to = first(params.to);
  if (!isDayKey(from)) from = defaultFrom;
  if (!isDayKey(to)) to = todayKey;
  if (to < from) [from, to] = [to, from];
  if (daysBetweenInclusive(from, to) > MAX_RANGE_DAYS) from = addDays(to, -(MAX_RANGE_DAYS - 1));

  const rawCampaign = (first(params.campaign) ?? DEFAULT_CAMPAIGN).trim().toLowerCase();
  const campaign = /^[a-z0-9._\-+ ]{1,64}$/.test(rawCampaign) ? rawCampaign : DEFAULT_CAMPAIGN;
  const group: ReportGrouping = first(params.group) === "day" ? "day" : "content";
  return { from, to, campaign, group };
}

/** One aggregate per (row key, event) from Mongo. */
export type EventFact = {
  key: string;
  event: TrackEvent;
  count: number;
  uniqueSids: number;
  newSignins: number;
  revenue: number;
};

export type MetricRow = {
  key: string;
  landingViews: number;
  connects: number;
  copyIp: number;
  discordClicks: number;
  newSignins: number;
  firstJoins: number;
  checkouts: number;
  purchases: number;
  revenue: number;
  connectRate: number | null;
  firstJoinRate: number | null;
  purchaseRate: number | null;
};

function emptyRow(key: string): MetricRow {
  return {
    key,
    landingViews: 0,
    connects: 0,
    copyIp: 0,
    discordClicks: 0,
    newSignins: 0,
    firstJoins: 0,
    checkouts: 0,
    purchases: 0,
    revenue: 0,
    connectRate: null,
    firstJoinRate: null,
    purchaseRate: null,
  };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

function withRates(row: MetricRow): MetricRow {
  return {
    ...row,
    revenue: Math.round(row.revenue * 100) / 100,
    connectRate: rate(row.connects, row.landingViews),
    firstJoinRate: rate(row.firstJoins, row.landingViews),
    purchaseRate: rate(row.purchases, row.landingViews),
  };
}

function applyFact(row: MetricRow, fact: EventFact): void {
  switch (fact.event) {
    case "landing_view":
      row.landingViews += fact.uniqueSids;
      break;
    case "server_connect":
      row.connects += fact.uniqueSids;
      break;
    case "server_copy_ip":
      row.copyIp += fact.count;
      break;
    case "discord_click":
      row.discordClicks += fact.count;
      break;
    case "steam_signin":
      row.newSignins += fact.newSignins;
      break;
    case "server_first_join":
      row.firstJoins += fact.count;
      break;
    case "vip_checkout_start":
      row.checkouts += fact.count;
      break;
    case "vip_purchase":
      row.purchases += fact.count;
      row.revenue += fact.revenue;
      break;
  }
}

const CONTENT_ORDER = ["horizontal", "short"];

function compareContentKeys(a: string, b: string): number {
  const rank = (key: string) => {
    const known = CONTENT_ORDER.indexOf(key);
    if (known >= 0) return known;
    if (key === NO_CONTENT_BUCKET) return 90;
    if (key === ORGANIC_BUCKET) return 91;
    if (key === OTHER_BUCKET) return 92;
    return 10;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}

/**
 * Build table rows. Content grouping always lists horizontal, short and
 * organic; day grouping lists every day in range (zeros included).
 */
export function buildMetricRows(
  facts: EventFact[],
  options: { group: ReportGrouping; dayKeys?: string[] },
): MetricRow[] {
  const rows = new Map<string, MetricRow>();
  const seed =
    options.group === "day" ? (options.dayKeys ?? []) : [...CONTENT_ORDER, ORGANIC_BUCKET];
  for (const key of seed) rows.set(key, emptyRow(key));
  for (const fact of facts) {
    const row = rows.get(fact.key) ?? emptyRow(fact.key);
    applyFact(row, fact);
    rows.set(fact.key, row);
  }
  const keys = [...rows.keys()].sort(
    options.group === "day" ? (a, b) => a.localeCompare(b) : compareContentKeys,
  );
  return keys.map((key) => withRates(rows.get(key)!));
}

/** Totals over facts that were aggregated without a row key. */
export function totalRow(facts: EventFact[], key = "Total"): MetricRow {
  const row = emptyRow(key);
  for (const fact of facts) applyFact(row, fact);
  return withRates(row);
}

export const METRIC_COLUMNS: {
  key: keyof MetricRow;
  label: string;
  kind: "count" | "inr" | "rate";
}[] = [
  { key: "landingViews", label: "Landing views (unique)", kind: "count" },
  { key: "connects", label: "Connect clicks (unique)", kind: "count" },
  { key: "copyIp", label: "Copy IP", kind: "count" },
  { key: "discordClicks", label: "Discord clicks", kind: "count" },
  { key: "newSignins", label: "Steam sign-ins (new)", kind: "count" },
  { key: "firstJoins", label: "First server joins", kind: "count" },
  { key: "checkouts", label: "Checkouts", kind: "count" },
  { key: "purchases", label: "VIP purchases", kind: "count" },
  { key: "revenue", label: "Revenue ₹", kind: "inr" },
  { key: "connectRate", label: "Connect ÷ landing", kind: "rate" },
  { key: "firstJoinRate", label: "First join ÷ landing", kind: "rate" },
  { key: "purchaseRate", label: "Purchase ÷ landing", kind: "rate" },
];

export type ComparisonRow = {
  label: string;
  kind: "count" | "inr" | "rate";
  baselinePerDay: number | null;
  campaignPerDay: number | null;
  change: number | null;
};

/**
 * Before vs during. Counts are compared per day (the ranges differ in
 * length); rates are compared directly.
 */
export function buildComparison(
  baseline: MetricRow,
  baselineDays: number,
  campaign: MetricRow,
  campaignDays: number,
): ComparisonRow[] {
  return METRIC_COLUMNS.map((column) => {
    const b = baseline[column.key];
    const c = campaign[column.key];
    const perDay = (value: unknown, days: number) =>
      typeof value === "number" ? (column.kind === "rate" ? value : value / Math.max(1, days)) : null;
    const baselinePerDay = perDay(b, baselineDays);
    const campaignPerDay = perDay(c, campaignDays);
    const change =
      baselinePerDay !== null && campaignPerDay !== null && baselinePerDay > 0
        ? (campaignPerDay - baselinePerDay) / baselinePerDay
        : null;
    return { label: column.label, kind: column.kind, baselinePerDay, campaignPerDay, change };
  });
}

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  // Neutralize spreadsheet formula injection and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(text) && typeof value === "string" ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Aggregates only: no per-row events and no user ids. */
export function metricRowsToCsv(rows: MetricRow[], filters: ReportFilters): string {
  const groupLabel = filters.group === "day" ? "day" : "utm_content";
  const header = [groupLabel, ...METRIC_COLUMNS.map((column) => column.key)];
  const lines = [header.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.key,
        ...METRIC_COLUMNS.map((column) => {
          const value = row[column.key];
          if (typeof value !== "number") return null;
          return column.kind === "rate" ? Number(value.toFixed(4)) : value;
        }),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
