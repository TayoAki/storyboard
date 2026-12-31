import { getDb, saveCalendarCode } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { CALENDAR_CALLBACK, CALENDAR_COOKIE, checkReturn } from "../oauth";

/** Back from Google or Microsoft. The one-time code is stored encrypted; the worker exchanges it. */
export async function GET(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const query = request.nextUrl.searchParams;
  const back = (problem?: string) => {
    const response = new NextResponse(null, { status: 303, headers: { location: `/calendar/connections${problem ? `?problem=${problem}` : ""}` } });
    response.cookies.set(CALENDAR_COOKIE, "", { path: CALENDAR_CALLBACK, maxAge: 0 });
    return response;
  };
  const checked = checkReturn({ state: query.get("state"), cookie: request.cookies.get(CALENDAR_COOKIE)?.value ?? null, accountId: account.id });
  if (!checked) return back("expired");
  const code = query.get("code");
  if (query.get("error") || !code || code.length > 4000) return back("cancelled");
  const saved = await saveCalendarCode(getDb(), account.id, { provider: checked.service, code, verifier: checked.verifier, redirectUri: checked.redirectUri });
  return back(saved.ok ? undefined : "refused");
}
