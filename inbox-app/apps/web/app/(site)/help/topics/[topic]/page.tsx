import Link from "next/link";
import { notFound } from "next/navigation";
import { Hero, LinkIndex } from "@/components/site/parts";
import { ARTICLES } from "@/content/help";
import { TOPICS } from "@/content/help/types";
import { pageMeta } from "@/lib/site/config";

type Props = { params: Promise<{ topic: string }> };
const find = async (params: Props["params"]) => {
  const { topic } = await params;
  return TOPICS.find((entry) => entry.id === topic);
};

export async function generateMetadata({ params }: Props) {
  const topic = await find(params);
  return topic ? pageMeta({ title: `Help: ${topic.title}`, description: topic.line, path: `/help/topics/${topic.id}` }) : {};
}

export default async function TopicPage({ params }: Props) {
  const topic = await find(params);
  if (!topic) notFound();
  return (
    <>
      <div className="site-wrap" style={{ paddingTop: "var(--s-5)" }}>
        <nav aria-label="You are here"><ol className="site-crumbs"><li><Link href="/help">Help</Link></li><li aria-current="page">{topic.title}</li></ol></nav>
      </div>
      <Hero title={topic.title} lead={topic.line} />
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        <LinkIndex items={ARTICLES.filter((article) => article.topic === topic.id).map((article) => ({ href: `/help/${article.slug}`, name: article.title, line: article.summary }))} />
      </div>
    </>
  );
}
