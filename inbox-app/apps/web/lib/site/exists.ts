import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { USE_CASES } from "@/content/use-cases";
import { FEATURES } from "./nav";

/** Addresses below the sections of the public site. Anything else there is a page not found. */
const KNOWN = new Set([
  ...FEATURES.map((feature) => `/features/${feature.slug}`),
  ...USE_CASES.map((item) => `/use-cases/${item.slug}`),
  ...TOPICS.map((topic) => `/help/topics/${topic.id}`),
  ...ARTICLES.map((article) => `/help/${article.slug}`),
  "/help/search",
]);

/** `pathname` is known to belong to the public site (isSitePath). */
export function sitePageExists(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "");
  return path.lastIndexOf("/") === 0 || KNOWN.has(path);
}
