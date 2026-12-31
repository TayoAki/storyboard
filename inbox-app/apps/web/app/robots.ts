import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site/config";

export const dynamic = "force-dynamic";

/**
 * Search engines may read the public site and nothing else, and only once the
 * operator has set APP_URL. The app itself is closed anyway: it needs a session.
 */
export default function robots(): MetadataRoute.Robots {
  const origin = siteOrigin();
  if (!origin) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: ["/$", "/features", "/use-cases", "/safety", "/security", "/accuracy", "/limits", "/pricing", "/about", "/contact", "/changelog", "/status", "/help", "/privacy", "/terms", "/_next/static/"],
      disallow: "/",
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}
