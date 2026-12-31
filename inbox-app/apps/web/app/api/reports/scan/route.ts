import { cancelReportHistory, getDb, requestReportHistory, requestReportUpdate, resumeReportHistory } from "@app/db";
import { NextResponse } from "next/server";
import { readBody, refuse } from "@/app/api/reports/shared";
import { scanSchema } from "@/components/reports/schema";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Start, stop or carry on reading past mail, or look for new mail now. The worker does the reading. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, scanSchema);
  if (!body.ok) return body.response;
  const db = getDb();
  const account = await requireAccount();
  if (account.status !== "active" && body.data.action !== "stop") return refuse("Connect the mailbox first.", 409);
  switch (body.data.action) {
    case "start": { const result = await requestReportHistory(db, account.id, body.data.back); return result.ok ? NextResponse.json({ ok: true }) : refuse(result.error, 409); }
    case "stop": return (await cancelReportHistory(db, account.id)) ? NextResponse.json({ ok: true }) : refuse("Nothing is being read right now.", 409);
    case "resume": return (await resumeReportHistory(db, account.id)) ? NextResponse.json({ ok: true }) : refuse("There is nothing to carry on with.", 409);
    case "update": return (await requestReportUpdate(db, account.id)) ? NextResponse.json({ ok: true }) : refuse("The app is checking already, or reports are off.", 409);
  }
}
