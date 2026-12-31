import { findSession, getDb, memberAccess, renewSession, ruleLockProblem } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { accessProblem, classifyRequest, NEED_HEADER, ruleTouched } from "@/lib/auth/access";
import { classifyPath, crossSiteProblem, gatedPage, isApiPath, loginPath, safeNextPath, sessionCookieName, sessionCookieOptions } from "@/lib/auth/policy";
import { devPagesEnabled } from "@/lib/nav";

/**
 * Runs before every route and page (Next 16's request-interception file).
 *
 * 1. A state-changing request from another site is refused (403).
 * 2. Anything not signed in is refused: 401 for /api, a redirect to /login for
 *    pages. The session is looked up in the database, so a revoked or expired
 *    session stops working at once.
 * 3. Someone whose role in the mailbox does not allow what the address does is
 *    refused with 403. What an address does is listed in lib/auth/access.ts;
 *    a new one that nobody listed needs at least a member to change anything.
 * 4. Pages that only exist under a condition answer a real 404 otherwise.
 * 5. A session in use has its expiry pushed out (sliding renewal).
 *
 * The paths this does not guard are listed in lib/auth/policy.ts (classifyPath).
 * Routes still call devAccessDenied() and requireAccount(), which check the
 * session again: this file is the first gate, not the only one.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const kind = classifyPath(pathname);
  if (kind === "exempt") return NextResponse.next();
  const { need, mailboxInPath } = classifyRequest(request.method, pathname);
  // Set on every request that goes on, so a value the browser sent is always replaced.
  const forward = new Headers(request.headers);
  forward.set(NEED_HEADER, need);
  const next = () => NextResponse.next({ request: { headers: forward } });
  const api = isApiPath(pathname);

  const crossSite = crossSiteProblem(request);
  if (crossSite) return NextResponse.json({ error: `${crossSite} Refused.` }, { status: 403 });

  const gate = gatedPage(pathname);
  if (gate === "kit" && !devPagesEnabled()) return notFound(request, forward);

  const token = request.cookies.get(sessionCookieName())?.value;
  const session = await findSession(getDb(), token);

  if (kind === "public") {
    // Someone already signed in has no use for the sign-in screen.
    if (pathname === "/login" && session) return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.url));
    return next();
  }

  if (!session) {
    const response = api
      ? NextResponse.json({ error: "Sign in to continue." }, { status: 401 })
      : NextResponse.redirect(new URL(loginPath(`${pathname}${search}`), request.url));
    if (token) response.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
    return response;
  }

  if (gate === "sandbox" && session.mailbox?.provider !== "sandbox") return notFound(request, forward);
  // Everything but the mailbox and sign-in screens and routes works on a mailbox: without one, pages go to
  // the Mailboxes screen and API routes say so plainly instead of failing inside the route.
  if (!session.mailbox && !MAILBOX_FREE.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return api ? NextResponse.json({ error: "No mailbox yet. Add one on the Mailboxes screen." }, { status: 409 }) : NextResponse.redirect(new URL("/accounts", request.url));
  }

  // An address that names a mailbox is decided by the role in that one. Someone who is not in it is let through: the route answers "not found".
  const access = mailboxInPath !== null ? await memberAccess(getDb(), session.user.id, mailboxInPath) : session.mailbox;
  const problem = access ? accessProblem(access, need) : null;
  if (problem) return NextResponse.json({ error: problem }, { status: 403 });
  const rule = ruleTouched(request.method, pathname);
  if (rule && session.mailbox) {
    const locked = await ruleLockProblem(getDb(), { accountId: session.mailbox.id, role: session.mailbox.role }, rule === "all" ? undefined : rule);
    if (locked) return NextResponse.json({ error: locked }, { status: 403 });
  }

  const response = next();
  const renewed = await renewSession(getDb(), session);
  if (renewed && token) response.cookies.set(sessionCookieName(), token, sessionCookieOptions(renewed));
  return response;
}

/** What a signed-in person can use before they have a mailbox. */
const MAILBOX_FREE = ["/accounts", "/api/accounts", "/api/auth", "/invite", "/api/team/invitations/accept"];

/** The app's own "Page not found" screen with a real 404 status: a rewrite to an address no route can have. */
function notFound(request: NextRequest, headers: Headers): NextResponse {
  return NextResponse.rewrite(new URL("/_not-found/gated", request.url), { status: 404, request: { headers } });
}

export const config = {
  // Everything except the framework's own files. Paths are never skipped by file extension: "/api/things/x.js" must be guarded too.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
