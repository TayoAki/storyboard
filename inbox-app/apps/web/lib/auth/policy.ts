/**
 * The rules the request-interception layer (proxy.ts) applies. Pure functions
 * with no imports, so they are tested directly and cannot drift from what the
 * proxy does.
 */

type Env = Record<string, string | undefined>;

/**
 * - exempt:    not ours to guard. Health checks, the API-key API under /api/v1,
 *              provider webhooks that prove themselves by their own signature or
 *              secret (named one by one), and the framework's own /_next paths.
 * - public:    reachable signed out (the public site, the sign-in screen and its endpoints), but
 *              still protected against cross-site requests.
 * - protected: everything else. Needs a live session.
 *
 * Deny by default: a path nobody listed is protected.
 */
export type PathKind = "exempt" | "public" | "protected";

const PUBLIC_PATHS = new Set(["/login", "/favicon.ico", "/api/auth/dev", "/api/auth/google/start", "/api/auth/google/callback", "/api/auth/signout"]);
// The booking page for guests (app/book), signed out: its four API routes by exact name, and its pages by shape.
for (const path of ["/api/book/slots", "/api/book/create", "/api/book/cancel", "/api/book/reschedule"]) PUBLIC_PATHS.add(path);
/** /book/<host>, /book/<host>/<type>, /book/cancel/<token> and /book/reschedule/<token>: one or two plain parts and nothing below. */
const BOOKING_PAGE = /^\/book\/[a-z0-9-]{1,40}(?:\/[A-Za-z0-9_-]{1,64})?$/;
// The public site (see isSitePath below): what search engines ask for, and the anonymous "Was this helpful?" count.
for (const path of ["/robots.txt", "/sitemap.xml", "/api/help/feedback"]) PUBLIC_PATHS.add(path);
// The second step of signing in, and what a person sees after closing their account: both have no session by design.
for (const path of ["/security/verify", "/security/closing", "/api/security/verify"]) PUBLIC_PATHS.add(path);
/** The API routes that work signed out. The route-scan test checks this list against the routes that exist. */
export const PUBLIC_API_ROUTES = [...PUBLIC_PATHS].filter((path) => path.startsWith("/api/"));

/**
 * Webhooks called by a provider, not a browser. Each route here MUST check the
 * provider's signature or secret itself: nothing else protects it. Anything a
 * signed-in person uses (such as /api/ingest/sandbox) does not belong here.
 */
export const SIGNED_WEBHOOKS = ["/api/ingest/composio", "/api/telegram", "/api/slack/events", "/api/slack/actions", "/api/teams/notify", "/api/teams/heard"];

/**
 * This app as a tool server for other AI tools. No browser session counts
 * there: the route checks an API key itself, for every request.
 */
export const API_KEY_ROUTES = ["/api/mcp"];

/** Stripe's events, which prove themselves by a signature. This one address and nothing below or beside it: the rest of /api/billing needs a session. */
export const PAYMENT_WEBHOOK = "/api/billing/webhook";

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/**
 * Pages of the public site, which anyone may read. They live in app/(site) and
 * get its frame instead of the app's. `test/site-public.test.ts` fails when a
 * page outside that folder is reachable here, or one inside it is not.
 */
const SITE_PAGES = new Set(["/home", "/safety", "/security", "/accuracy", "/limits", "/pricing", "/about", "/contact", "/privacy", "/terms", "/changelog", "/status"]);
const SITE_SECTIONS = ["/features", "/use-cases", "/help"];
export function isSitePath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
  return SITE_PAGES.has(path) || SITE_SECTIONS.some((prefix) => under(path, prefix));
}

/** The files that make the app installable (public/, app/manifest.ts). A phone fetches them without signing in, and nobody's data is in them. */
export const INSTALL_FILES = ["/manifest.webmanifest", "/sw.js", "/offline.html", "/icons/app-180.png", "/icons/app-192.png", "/icons/app-512.png", "/icons/app-mask-512.png", "/icons/badge-96.png"];

export function classifyPath(pathname: string): PathKind {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
  if (path.startsWith("/_next/") || path.startsWith("/__nextjs")) return "exempt";
  if (INSTALL_FILES.includes(pathname)) return "exempt";
  if (path === "/api/health" || under(path, "/api/v1") || API_KEY_ROUTES.includes(path) || path === PAYMENT_WEBHOOK || SIGNED_WEBHOOKS.some((prefix) => under(path, prefix))) return "exempt";
  if (BOOKING_PAGE.test(path)) return "public";
  if (isSitePath(path)) return "public";
  return PUBLIC_PATHS.has(path) ? "public" : "protected";
}

export const isApiPath = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
export const isStateChanging = (method: string) => !SAFE_METHODS.has(method.toUpperCase());

/**
 * Why a state-changing request must be refused as cross-site, or null when it
 * is same-site. A browser says where a request came from in `Sec-Fetch-Site`
 * and `Origin`; a page on another site cannot forge either. A request carrying
 * neither is refused too, so a caller has to say where it comes from.
 */
export function crossSiteProblem(request: { method: string; headers: { get(name: string): string | null } }, env: Env = process.env): string | null {
  if (!isStateChanging(request.method)) return null;
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (site && site !== "same-origin") return "This request came from another site.";
  if (origin) {
    if (!sameOrigin(origin, request.headers.get("host"), env)) return "This request came from another site.";
    return null;
  }
  return site === "same-origin" ? null : "This request does not say which site it came from.";
}

function sameOrigin(origin: string, host: string | null, env: Env): boolean {
  let sent: URL;
  try {
    sent = new URL(origin);
  } catch {
    return false; // includes the literal "null" a sandboxed page sends
  }
  if (sent.protocol !== "http:" && sent.protocol !== "https:") return false;
  const app = appOriginFromEnv(env);
  if (app && sent.origin === app) return true;
  return !!host && sent.host === host.toLowerCase();
}

/** The public address of the app from APP_URL (scheme, host and port only), or null when unset or not a web address. */
export function appOriginFromEnv(env: Env = process.env): string | null {
  if (!env.APP_URL) return null;
  try {
    const url = new URL(env.APP_URL);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Where to go after signing in. Only a path on this site is accepted:
 * anything that could leave the site (another host, `//host`, a backslash, a
 * scheme, control characters) becomes "/". API paths and the sign-in screen
 * itself are not destinations either.
 */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || value.length > 2000) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, "http://same.site");
  } catch {
    return "/";
  }
  if (url.origin !== "http://same.site" || url.pathname.startsWith("//")) return "/";
  if (isApiPath(url.pathname) || url.pathname === "/login" || url.pathname.startsWith("/_next/")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The sign-in address that returns to `path` afterwards. */
export function loginPath(path: string): string {
  const next = safeNextPath(path);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

/** Development sign-in exists outside production, or when the operator sets ALLOW_DEV_LOGIN=1. Nothing in a request can turn it on. */
export function devLoginEnabled(env: Env = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ALLOW_DEV_LOGIN === "1";
}

/** The built-in test mailbox can be added outside production, or when the operator sets ALLOW_SANDBOX_MAILBOX=1. */
export function sandboxMailboxesEnabled(env: Env = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ALLOW_SANDBOX_MAILBOX === "1";
}

/** Pages that answer "not found" unless a condition holds. The proxy turns these into a real 404. */
export function gatedPage(pathname: string): "kit" | "sandbox" | "billing" | null {
  // Developer pages share one switch.
  if (under(pathname, "/kit") || under(pathname, "/evals")) return "kit";
  if (under(pathname, "/sandbox")) return "sandbox";
  // The plan and its use are shown everywhere; everything about paying only where plans are sold.
  if (under(pathname, "/billing") && !["/billing", "/billing/usage"].includes(pathname.replace(/\/+$/, ""))) return "billing";
  return null;
}

const SESSION_COOKIE_DEV = "inbox_session";
/** The `__Host-` prefix makes browsers refuse the cookie unless it is Secure, host-only and for the whole site. */
const SESSION_COOKIE_PROD = "__Host-inbox_session";

export function sessionCookieName(env: Env = process.env): string {
  return env.NODE_ENV === "production" ? SESSION_COOKIE_PROD : SESSION_COOKIE_DEV;
}

export function sessionCookieOptions(expires: Date, env: Env = process.env) {
  return { httpOnly: true, sameSite: "lax" as const, secure: env.NODE_ENV === "production", path: "/", expires };
}

/** A short "Chrome on macOS" from a User-Agent header, for the list of signed-in devices. */
export function describeUserAgent(userAgent: string | null | undefined): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /OPR\/|Opera/.test(userAgent) ? "Opera"
    : /Firefox\//.test(userAgent) ? "Firefox"
    : /Chrome\/|CriOS\//.test(userAgent) ? "Chrome"
    : /Safari\//.test(userAgent) ? "Safari"
    : /curl\//i.test(userAgent) ? "curl"
    : null;
  const system = /iPhone|iPad|iPod/.test(userAgent) ? "iOS"
    : /Android/.test(userAgent) ? "Android"
    : /Windows/.test(userAgent) ? "Windows"
    : /Mac OS X|Macintosh/.test(userAgent) ? "macOS"
    : /CrOS/.test(userAgent) ? "ChromeOS"
    : /Linux/.test(userAgent) ? "Linux"
    : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown device";
}
