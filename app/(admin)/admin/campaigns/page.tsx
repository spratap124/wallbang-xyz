import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonVariants } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { isMongoConfigured } from "@/lib/mongo";
import { istDayKey } from "@/lib/time/ist";
import { getCampaignReport, isCampaignAdmin } from "@/lib/tracking/campaign-report";
import {
  BASELINE_RANGE,
  CAMPAIGN_RANGE,
  METRIC_COLUMNS,
  parseReportFilters,
  type ComparisonRow,
  type MetricRow,
  type ReportFilters,
} from "@/lib/tracking/report-logic";
import { cn } from "@/lib/utils";
import { createPageMetadata } from "@/seo/metadata";

export const dynamic = "force-dynamic";

export const metadata: Metadata = createPageMetadata({
  title: "Admin Campaigns",
  description: "First-party YouTube promotion funnel reporting.",
  path: "/admin/campaigns",
  noIndex: true,
});

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

function formatValue(value: number | null, kind: "count" | "inr" | "rate"): string {
  if (value === null) return "—";
  if (kind === "inr") return inr.format(value);
  if (kind === "rate") return `${(value * 100).toFixed(1)}%`;
  return Number.isInteger(value) ? value.toLocaleString("en-IN") : value.toFixed(1);
}

function formatChange(change: number | null): string {
  if (change === null) return "—";
  const pct = change * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(0)}%`;
}

function queryString(filters: ReportFilters, overrides: Partial<ReportFilters> = {}): string {
  const merged = { ...filters, ...overrides };
  return new URLSearchParams({
    from: merged.from,
    to: merged.to,
    campaign: merged.campaign,
    group: merged.group,
  }).toString();
}

export default async function AdminCampaignsPage({ searchParams }: PageProps) {
  const user = await getSession();
  if (!user || !isMongoConfigured() || !(await isCampaignAdmin(user.id))) {
    notFound();
  }

  const filters = parseReportFilters(await searchParams, istDayKey(new Date()));
  const report = await getCampaignReport(filters);
  const groupLabel = filters.group === "day" ? "Day (IST)" : "utm_content";

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Campaigns</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          First-party funnel for the YouTube promotions: anonymous, aggregate, bots excluded.
        </p>
        <p className="text-muted-foreground mt-1 text-xs">
          {filters.from} → {filters.to} (IST) · utm_campaign “{filters.campaign}” · computed in{" "}
          {report.generatedInMs} ms
        </p>
      </div>

      <form
        method="get"
        className="border-border bg-card flex flex-wrap items-end gap-3 rounded-xl border p-4 text-sm"
      >
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">From</span>
          <input
            type="date"
            name="from"
            defaultValue={filters.from}
            className="border-input bg-background h-9 rounded-md border px-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">To</span>
          <input
            type="date"
            name="to"
            defaultValue={filters.to}
            className="border-input bg-background h-9 rounded-md border px-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">utm_campaign</span>
          <input
            type="text"
            name="campaign"
            defaultValue={filters.campaign}
            className="border-input bg-background h-9 w-36 rounded-md border px-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">Group by</span>
          <select
            name="group"
            defaultValue={filters.group}
            className="border-input bg-background h-9 rounded-md border px-2"
          >
            <option value="content">utm_content</option>
            <option value="day">Day</option>
          </select>
        </label>
        <button type="submit" className={buttonVariants({ size: "sm" })}>
          Apply
        </button>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Link
            href={`/admin/campaigns?${queryString(filters, BASELINE_RANGE)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Baseline 17–23 Dec
          </Link>
          <Link
            href={`/admin/campaigns?${queryString(filters, CAMPAIGN_RANGE)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Campaign 24 Dec – 4 Jan
          </Link>
          <a
            href={`/api/v1/admin/campaigns/export?${queryString(filters)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Export CSV
          </a>
        </div>
      </form>

      <MetricsTable
        title={filters.group === "day" ? "By day" : "By promotion"}
        groupLabel={groupLabel}
        rows={report.rows}
        total={report.total}
      />

      <DailyBars days={report.days} />

      <ComparisonTable
        rows={report.comparison.rows}
        baseline={report.comparison.baseline}
        campaign={report.comparison.campaign}
      />

      <p className="text-muted-foreground text-xs">
        Unique counts use the anonymous 30-minute visit id. Sign-ins, first joins and purchases are
        recorded server-side and work with ad blockers. Rows older than 180 days are deleted
        automatically.
      </p>
    </div>
  );
}

function MetricsTable({
  title,
  groupLabel,
  rows,
  total,
}: {
  title: string;
  groupLabel: string;
  rows: MetricRow[];
  total: MetricRow;
}) {
  return (
    <section className="border-border bg-card overflow-hidden rounded-xl border">
      <div className="border-border border-b px-4 py-4">
        <h2 className="font-semibold">{title}</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[72rem] text-left text-sm">
          <thead className="bg-secondary/40 text-muted-foreground border-b text-xs">
            <tr>
              <th className="px-4 py-3 font-medium">{groupLabel}</th>
              {METRIC_COLUMNS.map((column) => (
                <th key={column.key} className="px-3 py-3 text-right font-medium">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border/60 divide-y">
            {rows.map((row) => (
              <MetricRowView key={row.key} row={row} />
            ))}
            <MetricRowView row={{ ...total, key: "Total" }} emphasis />
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MetricRowView({ row, emphasis = false }: { row: MetricRow; emphasis?: boolean }) {
  return (
    <tr className={cn("hover:bg-secondary/20", emphasis && "bg-secondary/30 font-semibold")}>
      <td className="px-4 py-3 font-medium whitespace-nowrap">{row.key}</td>
      {METRIC_COLUMNS.map((column) => {
        const value = row[column.key];
        return (
          <td key={column.key} className="px-3 py-3 text-right tabular-nums">
            {formatValue(typeof value === "number" ? value : null, column.kind)}
          </td>
        );
      })}
    </tr>
  );
}

function DailyBars({ days }: { days: MetricRow[] }) {
  const max = Math.max(1, ...days.map((day) => day.landingViews));
  return (
    <section className="border-border bg-card rounded-xl border p-4">
      <h2 className="font-semibold">Per day</h2>
      <p className="text-muted-foreground mt-1 text-xs">
        Bar: landing views (unique). Numbers: connects · first joins · purchases.
      </p>
      <ul className="mt-4 space-y-1.5">
        {days.map((day) => (
          <li key={day.key} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 text-xs">
            <span className="text-muted-foreground tabular-nums">{day.key}</span>
            <span className="bg-secondary/40 h-3 overflow-hidden rounded-sm">
              <span
                className="bg-primary block h-full rounded-sm"
                style={{ width: `${(day.landingViews / max) * 100}%` }}
              />
            </span>
            <span className="tabular-nums whitespace-nowrap">
              {day.landingViews} · {day.connects} · {day.firstJoins} · {day.purchases}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ComparisonTable({
  rows,
  baseline,
  campaign,
}: {
  rows: ComparisonRow[];
  baseline: { from: string; to: string; days: number };
  campaign: { from: string; to: string; days: number };
}) {
  return (
    <section className="border-border bg-card overflow-hidden rounded-xl border">
      <div className="border-border border-b px-4 py-4">
        <h2 className="font-semibold">Before vs during</h2>
        <p className="text-muted-foreground mt-1 text-xs">
          All traffic. Baseline {baseline.from} → {baseline.to} ({baseline.days} days) vs campaign{" "}
          {campaign.from} → {campaign.to} ({campaign.days} days). Counts are per-day averages;
          rates are compared directly.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <thead className="bg-secondary/40 text-muted-foreground border-b text-xs">
            <tr>
              <th className="px-4 py-3 font-medium">Metric</th>
              <th className="px-4 py-3 text-right font-medium">Baseline / day</th>
              <th className="px-4 py-3 text-right font-medium">Campaign / day</th>
              <th className="px-4 py-3 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="divide-border/60 divide-y">
            {rows.map((row) => (
              <tr key={row.label} className="hover:bg-secondary/20">
                <td className="px-4 py-3">{row.label}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatValue(row.baselinePerDay, row.kind)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatValue(row.campaignPerDay, row.kind)}
                </td>
                <td
                  className={cn(
                    "px-4 py-3 text-right tabular-nums",
                    row.change !== null && row.change > 0 && "text-emerald-400",
                    row.change !== null && row.change < 0 && "text-destructive",
                  )}
                >
                  {formatChange(row.change)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
