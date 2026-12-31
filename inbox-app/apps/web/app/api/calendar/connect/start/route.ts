import { NextResponse, type NextRequest } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { beginConnect, CALENDAR_CALLBACK, CALENDAR_COOKIE, isOutsideService } from "../oauth";

/** Send the browser to Google or Microsoft to allow reading calendars. */
export async function GET(request: NextRequest) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const service = request.nextUrl.searchParams.get("service");
  const account = await requireAccount();
  const started = isOutsideService(service) ? beginConnect(service, account.id) : null;
  if (!started) return new NextResponse(null, { status: 303, headers: { location: "/calendar/connections?problem=unavailable" } });
  const response = NextResponse.redirect(started.url);
  response.cookies.set(CALENDAR_COOKIE, started.cookie, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: CALENDAR_CALLBACK, expires: started.expires });
  return response;
}
