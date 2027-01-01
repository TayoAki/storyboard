import { isAdminPath } from "@app/core";
import { billingSetup, featureProblem, findSession, getDb, memberAccess, operatorFor, renewSession, ruleLockProblem, type SessionView } from "@app/db";
import { NextResponse, type NextRequest } from "next/server";
import { accessProblem, classifyRequest, NEED_HEADER, ruleTouched } from "@/lib/auth/access";
import { featureUsed } from "@/lib/auth/features";
import { previewRefusal } from "@/lib/auth/preview";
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
 * 3. Someone whose role in the mailbox does not allow what the address does is
 *    refused with 403. What an address does is listed in lib/auth/access.ts;
 *    a new one that nobody listed needs at least a member to change anything.
 * 4. Pages that only exist under a condition answer a real 404 otherwise.
 *    The operator's screens (/admin) exist for the people named in ADMIN_EMAILS
 *    only. Anyone else gets, at every step, the answer an address that does not
 *    exist would get, and at the end the same 404.
 *    So does a change to something the company's plan does not include (lib/auth/features.ts), with 402.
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
  const locked = previewRefusal(request.headers.get("authorization"));
  if (locked) return locked;
  const api = isApiPath(pathname);
  const admin = isAdminPath(pathname);
  // Asked about as an address nobody listed, so not even a refusal by role tells that it exists.
  const { need, mailboxInPath } = classifyRequest(request.method, admin ? (api ? "/api/-" : "/-") : pathname);
  const forward = (site = false, rewriteTo?: URL, status = 200) => passOn(request, need, site, rewriteTo, status);
  const notFound = () => forward(false, new URL("/_not-found/gated", request.url), 404); // the app's own screen: a rewrite to an address no route can have

  const crossSite = crossSiteProblem(request);
  if (crossSite) return NextResponse.json({ error: `${crossSite} Refused.` }, { status: 403 });

  const gate = gatedPage(pathname);
  if (gate === "kit" && !devPagesEnabled()) return notFound();

  const token = request.cookies.get(sessionCookieName())?.value;
  const session = await findSession(getDb(), token);

  if (kind === "public") {
    // Someone already signed in has no use for the sign-in screen.
    if (pathname === "/login" && session) return NextResponse.redirect(new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.url));
    if (!isSitePath(pathname)) return forward();
    // A real 404 with the site's own "no such page" (the page itself could only say so after a 200 had been sent).
    return sitePageExists(pathname) ? forward(true) : forward(true, new URL("/help/-", request.url), 404);
  }

  if (!session) {
    // The front door: signed out, "/" is the public home page. The address stays "/". A link into the activity list still asks for sign-in.
    if (pathname === "/" && wantsSiteHome(request)) {
      const home = forward(true, new URL("/home", request.url));
      if (token) home.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
      return home;
    }
    const response = api
      ? NextResponse.json({ error: "Sign in to continue." }, { status: 401 })
      : NextResponse.redirect(new URL(loginPath(`${pathname}${search}`), request.url));
    if (token) response.cookies.set(sessionCookieName(), "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
    return response;
  }

  const signedIn = (response: NextResponse) => renewed(response, session, token);
  if (admin && (await operatorFor(getDb(), session))) return signedIn(forward());
  if (gate === "billing" && !billingSetup().on) return notFound();
  if (gate === "sandbox" && session.mailbox?.provider !== "sandbox") return notFound();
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

  // What the company's plan does not include is refused in one place. Looking at what is there, and taking it away, always works.
  const feature = session.mailbox ? featureUsed(request.method, pathname) : null;
  const without = feature && (await featureProblem(getDb(), mailboxInPath || session.mailbox!.id, feature));
  if (without) return NextResponse.json({ error: without, upgrade: feature }, { status: 402 });

  return signedIn(admin ? notFound() : forward());
}

/** A session in use has its expiry pushed out. */
async function renewed(response: NextResponse, session: SessionView, token: string | undefined): Promise<NextResponse> {
  const until = await renewSession(getDb(), session);
  if (until && token) response.cookies.set(sessionCookieName(), token, sessionCookieOptions(until));
  return response;
}

/** What a signed-in person can use before they have a mailbox. */
const MAILBOX_FREE = ["/accounts", "/api/accounts", "/api/auth", "/invite", "/api/team/invitations/accept"];
MAILBOX_FREE.push("/company", "/api/company", "/billing", "/api/billing"); // a company has people and a plan before it has mail
MAILBOX_FREE.push("/security", "/privacy-choices", "/api/security"); // about the person; the parts about a mailbox say so when there is none

/** Lets the request through, telling the route what was checked and the root layout which frame to draw. Values the caller sent for either are always replaced. */
function passOn(request: NextRequest, need: string, site: boolean, rewriteTo?: URL, status = 200): NextResponse {
  const headers = new Headers(request.headers);
  headers.set(NEED_HEADER, need);
  headers.delete(SITE_FRAME_HEADER);
  if (site) headers.set(SITE_FRAME_HEADER, "site");
  return rewriteTo ? NextResponse.rewrite(rewriteTo, { status, request: { headers } }) : NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except the framework's own files. Paths are never skipped by file extension: "/api/things/x.js" must be guarded too.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
