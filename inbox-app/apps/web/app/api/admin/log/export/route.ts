import { getDb, listAdminLog, logAdmin } from "@app/db";
import { csvRow } from "@/components/admin/csv";
import { currentOperator } from "@/components/admin/server";
import { devAccessDenied } from "@/lib/account";

/** The newest 5,000 lines of the log as a spreadsheet file, with the same filters as the screen. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const operator = await currentOperator();
  if (!operator) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const value = (name: string) => query.get(name)?.slice(0, 200) || undefined;
  await logAdmin(getDb(), operator, { action: "log_exported", reason: "Downloaded the admin log" });
  const rows = await listAdminLog(getDb(), { action: value("action"), kind: value("kind"), target: value("target"), operator: value("operator"), limit: 5000 });
  const text = [["when", "who", "action", "about", "id", "mailbox", "why", "details"], ...rows.map((row) => [row.at.toISOString(), row.operator_email, row.action, row.target_kind, row.target_id, row.mailbox_id, row.reason, JSON.stringify(row.detail)])].map(csvRow).join("\r\n");
  return new Response(`\ufeff${text}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="admin-log.csv"', "cache-control": "no-store" } });
}
