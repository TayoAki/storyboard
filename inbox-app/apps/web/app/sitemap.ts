import type { MetadataRoute } from "next";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { USE_CASES } from "@/content/use-cases";
import { siteOrigin } from "@/lib/site/config";
import { STATIC_PAGES } from "@/lib/site/nav";

export const dynamic = "force-dynamic";

/** Every public page meant for search engines. Empty until APP_URL is set. Legal drafts and search results are left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  if (!origin) return [];
  return [
    ...STATIC_PAGES,
    ...USE_CASES.map((item) => `/use-cases/${item.slug}`),
    ...TOPICS.map((topic) => `/help/topics/${topic.id}`),
    ...ARTICLES.map((article) => `/help/${article.slug}`),
  ].map((path) => ({ url: `${origin}${path}` }));
}
