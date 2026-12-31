import Link from "next/link";
import { notFound } from "next/navigation";
import { describeRule } from "@/components/rules/summary";
import { Band, Hero, Ledger } from "@/components/site/parts";
import { ARTICLES } from "@/content/help";
import { USE_CASES } from "@/content/use-cases";
import { pageMeta } from "@/lib/site/config";

type Props = { params: Promise<{ slug: string }> };
const find = async (params: Props["params"]) => {
  const { slug } = await params;
  return USE_CASES.find((item) => item.slug === slug);
};

export async function generateMetadata({ params }: Props) {
  const item = await find(params);
  return item ? pageMeta({ title: item.title, description: item.line, path: `/use-cases/${item.slug}` }) : {};
}

export default async function UseCasePage({ params }: Props) {
  const item = await find(params);
  if (!item) notFound();
  const text = item.rule && describeRule(item.rule);
  return (
    <>
      <Hero title={item.title} lead={item.situation} />
      <Band title="What to set up" intro="The links open the app, and ask you to sign in first.">
        <div className="site-prose">
          <ol>
            {item.steps.map((step) => (
              <li key={step.title} style={{ marginBottom: "1.1em" }}>
                <strong>{step.title}.</strong> {step.text}
                {step.screen && <> <a href={step.screen.href}>Open {step.screen.label}</a></>}
              </li>
            ))}
          </ol>
        </div>
      </Band>
      {text && (
        <Band title="The rule, as the app would say it" intro="With invented addresses.">
          <Ledger rows={[{ term: "When an email", detail: `${text.when}.` }, { term: "Then", detail: `${text.then}.` }, { term: "Trust", detail: `${text.trust}.` }]} />
        </Band>
      )}
      <Band title="Watch out for">
        <p className="site-lead" style={{ color: "var(--ink)" }}>{item.watch}</p>
        <ul className="site-links" style={{ marginTop: "var(--s-6)" }}>
          {item.help.map((slug) => {
            const article = ARTICLES.find((entry) => entry.slug === slug);
            return article && <li key={slug}><Link href={`/help/${slug}`}>{article.title}</Link></li>;
          })}
          <li><Link href="/use-cases">All examples</Link></li>
        </ul>
      </Band>
    </>
  );
}
