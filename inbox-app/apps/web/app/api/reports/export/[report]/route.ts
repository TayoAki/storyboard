import { reportCsv } from "@app/core";
import { refuse } from "@/app/api/reports/shared";
import { openReport } from "@/components/reports/context";
import { exportReport } from "@/components/reports/export";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** The numbers behind one report as CSV, for the same period as the page. */
export async function GET(request: Request, { params }: { params: Promise<{ report: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  await requireAccount();
  const query = new URL(request.url).searchParams;
  const context = await openReport(Promise.resolve(Object.fromEntries(query)));
  if (!context || "off" in context) return refuse("Turn reports on first.", 409);
  const { report } = await params;
  const table = await exportReport(report, context, query);
  if (!table) return refuse("There is no such report.", 404);
  const span = context.range.covered;
  return new Response(reportCsv(table.head, table.rows), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${report}${span ? `-${span.from}-to-${span.to}` : ""}.csv"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
