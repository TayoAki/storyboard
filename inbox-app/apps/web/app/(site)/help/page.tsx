import Link from "next/link";
import { HelpSearch } from "@/components/help/Search";
import { Hero } from "@/components/site/parts";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Help centre", description: "Short answers about rules, approvals, drafts, clean-up and your data.", path: "/help" });
const SHOWN = 5;

export default function HelpPage() {
  return (
    <>
      <Hero title="How can we help?">
        <HelpSearch />
      </Hero>
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        <div className="site-help-cols">
          {TOPICS.map((topic) => {
            const articles = ARTICLES.filter((article) => article.topic === topic.id);
            return (
              <section key={topic.id} aria-labelledby={`topic-${topic.id}`}>
                <h2 className="site-h3" id={`topic-${topic.id}`}>{topic.title}</h2>
                <p className="site-small">{topic.line}</p>
                <ul className="site-links">
                  {articles.slice(0, SHOWN).map((article) => <li key={article.slug}><Link href={`/help/${article.slug}`}>{article.title}</Link></li>)}
                </ul>
                {articles.length > SHOWN && <p style={{ marginTop: "var(--s-3)" }}><Link href={`/help/topics/${topic.id}`}>All {articles.length}<span className="ui-sr-only"> about {topic.title.toLowerCase()}</span></Link></p>}
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
