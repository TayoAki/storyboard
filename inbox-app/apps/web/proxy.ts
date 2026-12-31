import { findSession, getDb, renewSession } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { classifyPath, crossSiteProblem, gatedPage, isApiPath, isSitePath, loginPath, safeNextPath, sessionCookieName, sessionCookieOptions } from "@/lib/auth/policy";
import { devPagesEnabled } from "@/lib/nav";
import { sitePageExists } from "@/lib/site/exists";
import { SITE_FRAME_HEADER, wantsSiteHome } from "@/lib/site/frame";

/**
 * Runs before every route and page (Next 16's request-interception file).
 *
 * 1. A state-changing request from another site is refused (403).
 * 2. Anything not signed in is refused: 401 for /api, a redirect to /login for
 *    pages. The session is looked up in the database, so a revoked or expired
 *    session stops working at once.
 *    The public site is open to anyone, and "/" is its home page for a visitor who is not signed in.
 * 3. Pages that only exist under a condition answer a real 404 otherwise.
 * 4. A session in use has its expiry pushed out (sliding renewal).
 *
 * The paths this does not guard are listed in lib/auth/policy.ts (classifyPath).
 * Routes still call devAccessDenied() and requireAccount(), which check the
 * session again: this file is the first gate, not the only one.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const kind = classifyPath(pathname);
  if (kind === "exempt") return NextResponse.next();
  const api = isApiPath(pathname);

  const crossSite = crossSiteProblem(request);
  if (crossSite) return NextResponse.json({ error: `${crossSite} Refused.` }, { status: 403 });

  const gate = gatedPage(pathname);
  if (gate === "kit" && !devPagesEnabled()) return notFound(request);

  const token = request.cookies.get(sessionCookieName())?.value;
  const session = await findSession(getDb(), token);

  if (kind === "public") {
    // Someone already signed in has no use for the sign-in screen.
    if (pathname === "/login" && session) return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.url));
    if (!isSitePath(pathname)) return forward(request, false);
    // A real 404 with the site's own "no such page" (the page itself could only say so after a 200 had been sent).
    return sitePageExists(pathname) ? forward(request, true) : forward(request, true, new URL("/help/-", request.url), 404);
  }

  if (!session) {
    // The front door: signed out, "/" is the public home page. The address stays "/". A link into the activity list still asks for sign-in.
    if (pathname === "/" && wantsSiteHome(request)) {
      const home = forward(request, true, new URL("/home", request.url));
      if (token) home.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
      return home;
    }
    const response = api
      ? NextResponse.json({ error: "Sign in to continue." }, { status: 401 })
      : NextResponse.redirect(new URL(loginPath(`${pathname}${search}`), request.url));
    if (token) response.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
    return response;
  }

  if (gate === "sandbox" && session.mailbox?.provider !== "sandbox") return notFound(request);
  // Everything but the mailbox and sign-in screens and routes works on a mailbox: without one, pages go to
  // the Mailboxes screen and API routes say so plainly instead of failing inside the route.
  if (!session.mailbox && !MAILBOX_FREE.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return api ? NextResponse.json({ error: "No mailbox yet. Add one on the Mailboxes screen." }, { status: 409 }) : NextResponse.redirect(new URL("/accounts", request.url));
  }

  const response = forward(request, false);
  const renewed = await renewSession(getDb(), session);
  if (renewed && token) response.cookies.set(sessionCookieName(), token, sessionCookieOptions(renewed));
  return response;
}

/** What a signed-in person can use before they have a mailbox. */
const MAILBOX_FREE = ["/accounts", "/api/accounts", "/api/auth"];
MAILBOX_FREE.push("/security", "/privacy-choices", "/api/security"); // about the person; the parts about a mailbox say so when there is none

/** Lets the request through, telling the root layout which frame to draw. A value the caller sent is always replaced. */
function forward(request: NextRequest, site: boolean, rewriteTo?: URL, status = 200): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete(SITE_FRAME_HEADER);
  if (site) headers.set(SITE_FRAME_HEADER, "site");
  return rewriteTo ? NextResponse.rewrite(rewriteTo, { status, request: { headers } }) : NextResponse.next({ request: { headers } });
}

/** The app's own "Page not found" screen with a real 404 status: a rewrite to an address no route can have. */
function notFound(request: NextRequest): NextResponse {
  return NextResponse.rewrite(new URL("/_not-found/gated", request.url), { status: 404 });
}

export const config = {
  // Everything except the framework's own files. Paths are never skipped by file extension: "/api/things/x.js" must be guarded too.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
