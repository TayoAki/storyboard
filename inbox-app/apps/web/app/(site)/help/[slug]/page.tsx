import Link from "next/link";
import { notFound } from "next/navigation";
import { ArticleBody } from "@/components/help/ArticleBody";
import { Feedback } from "@/components/help/Feedback";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { pageMeta } from "@/lib/site/config";
import { parseBody } from "@/lib/site/markup";

type Props = { params: Promise<{ slug: string }> };
const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return ARTICLES.find((article) => article.slug === slug);
};

export async function generateMetadata({ params }: Props) {
  const article = await find(params);
  return article ? pageMeta({ title: article.title, description: article.summary, path: `/help/${article.slug}` }) : {};
}

export default async function ArticlePage({ params }: Props) {
  const article = await find(params);
  if (!article) notFound();
  const topic = TOPICS.find((entry) => entry.id === article.topic)!;
  const headings = parseBody(article.body).flatMap((block) => (block.kind === "heading" ? [block] : []));
  const related = article.related.flatMap((slug) => ARTICLES.find((entry) => entry.slug === slug) ?? []);
  return (
    <div className="site-wrap" style={{ paddingBlock: "var(--s-5) clamp(48px, 7vw, 88px)" }}>
      <nav aria-label="You are here" style={{ marginBottom: "clamp(28px, 5vw, 56px)" }}>
        <ol className="site-crumbs"><li><Link href="/help">Help</Link></li><li><Link href={`/help/topics/${topic.id}`}>{topic.title}</Link></li></ol>
      </nav>
      <div className="site-article">
        <article>
          <h1 className="site-title" style={{ fontSize: "clamp(1.9rem, 4vw, 2.75rem)" }}>{article.title}</h1>
          <p className="site-lead" style={{ margin: "var(--s-4) 0 var(--s-6)" }}>{article.summary}</p>
          <div className="site-prose"><ArticleBody body={article.body} /></div>
          {article.screens.length > 0 && (
            <div className="site-screens">
              {article.screens.map((screen) => <a key={screen.href} href={screen.href} className="ui-btn ui-btn-secondary">Open {screen.label}</a>)}
            </div>
          )}
          <Feedback article={article.slug} />
        </article>
        <aside className="site-aside" aria-label="More help">
          {headings.length > 1 && (
            <nav aria-label="On this page">
              <h2>On this page</h2>
              <ul className="site-links">{headings.map((heading) => <li key={heading.id}><a href={`#${heading.id}`}>{heading.text}</a></li>)}</ul>
            </nav>
          )}
          <nav aria-label="Related articles">
            <h2>Related</h2>
            <ul className="site-links">{related.map((entry) => <li key={entry.slug}><Link href={`/help/${entry.slug}`}>{entry.title}</Link></li>)}</ul>
          </nav>
        </aside>
      </div>
    </div>
  );
}
