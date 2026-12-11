import { getSession } from "@/lib/auth/session";
import { isMongoConfigured } from "@/lib/mongo";
import { jsonError } from "@/lib/permissions/authz";
import { istDayKey } from "@/lib/time/ist";
import { getCampaignReport, isCampaignAdmin } from "@/lib/tracking/campaign-report";
import { metricRowsToCsv, parseReportFilters } from "@/lib/tracking/report-logic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** CSV of the selected campaign aggregates. ADMIN/OWNER only; 404 otherwise. */
export async function GET(request: Request): Promise<Response> {
  if (!isMongoConfigured()) {
    return jsonError("Not found.", 404);
  }
  const user = await getSession();
  if (!user || !(await isCampaignAdmin(user.id))) {
    return jsonError("Not found.", 404);
  }

  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const filters = parseReportFilters(params, istDayKey(new Date()));
  const report = await getCampaignReport(filters);
  const rows = [...report.rows, { ...report.total, key: "Total" }];
  const csv = metricRowsToCsv(rows, filters);

  const filename = `wallbang-campaigns-${filters.campaign.replace(/[^a-z0-9_-]/g, "_")}-${filters.from}-to-${filters.to}-by-${filters.group}.csv`;
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
