import { NextResponse, type NextRequest } from "next/server";
import { beginAuthorization, CALLBACK_PATH, googleConfig, OAUTH_COOKIE } from "@/lib/auth/google";
import { redirectTo } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Sends the browser to Google's consent screen. The PKCE verifier and nonce stay behind in a short-lived cookie. */
export async function GET(request: NextRequest) {
  const config = googleConfig();
  if (!config) return redirectTo("/login?error=google_unavailable");
  const started = beginAuthorization(config, { requestOrigin: request.nextUrl.origin, next: request.nextUrl.searchParams.get("next") });
  const response = NextResponse.redirect(started.url);
  response.cookies.set(OAUTH_COOKIE, started.cookie, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: CALLBACK_PATH, expires: started.expires,
  });
  return response;
}
