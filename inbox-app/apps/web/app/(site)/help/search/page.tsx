import Link from "next/link";
import { HelpSearch } from "@/components/help/Search";
import { Hero, LinkIndex } from "@/components/site/parts";
import { ARTICLES } from "@/content/help";
import { pageMeta } from "@/lib/site/config";
import { searchArticles } from "@/lib/site/search";

export const generateMetadata = () => pageMeta({ title: "Search help", description: "Search the help centre.", path: "/help/search", index: false });

export default async function HelpSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).q;
  const query = ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim().slice(0, 200);
  const hits = query ? searchArticles(ARTICLES, query) : [];
  return (
    <>
      <Hero title="Search help">
        <HelpSearch query={query} autoFocus={!query} />
        {query && <p role="status">{hits.length === 0 ? `Nothing found for “${query}”.` : `${hits.length} ${hits.length === 1 ? "article" : "articles"} for “${query}”`}</p>}
      </Hero>
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        {hits.length > 0 && <LinkIndex items={hits.map(({ article }) => ({ href: `/help/${article.slug}`, name: article.title, line: article.summary }))} />}
        {query && hits.length === 0 && (
          <div className="site-prose">
            <p>Try fewer or simpler words, such as “undo” or “archive”.</p>
            <p>Or <Link href="/help">look through the topics</Link>, or see <Link href="/contact">how to get in touch</Link>.</p>
          </div>
        )}
      </div>
    </>
  );
}
