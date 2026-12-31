import { Hero, LinkIndex } from "@/components/site/parts";
import { USE_CASES } from "@/content/use-cases";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Examples", description: "Six everyday email problems in a small business, and how to set the app up for each.", path: "/use-cases" });

export default function UseCasesPage() {
  return (
    <>
      <Hero title="Six email problems, and what to set up" lead="These are examples, not customer stories. Each one lists the steps and the screens you need." />
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        <LinkIndex items={USE_CASES.map((item) => ({ href: `/use-cases/${item.slug}`, name: item.title, line: item.line }))} />
      </div>
    </>
  );
}
