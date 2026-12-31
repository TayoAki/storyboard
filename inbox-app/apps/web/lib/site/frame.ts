import { hasFilters, parseFilters } from "@/components/activity/filters";

/**
 * How the root layout knows it is drawing a page of the public site rather
 * than a screen of the app: proxy.ts sets this request header, and removes any
 * value a visitor sent. Plain functions with no React.
 */
export const SITE_FRAME_HEADER = "x-inbox-site-frame";

/** True when a signed-out request for "/" should see the public home page. A link to a filtered activity list goes to sign-in instead, and back to the list afterwards. */
export function wantsSiteHome(request: { method: string; nextUrl: { searchParams: URLSearchParams } }): boolean {
  return (request.method === "GET" || request.method === "HEAD") && !hasFilters(parseFilters(request.nextUrl.searchParams));
}
