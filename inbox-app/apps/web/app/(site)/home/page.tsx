import Link from "next/link";
import { ScenePlayer } from "@/components/film/ScenePlayer";
import { RuleSentence } from "@/components/site/demos/RuleSentence";
import { Band, Hero, Ledger, LinkIndex, Promises } from "@/components/site/parts";
import { TryIt } from "@/components/site/TryIt";
import { FEATURE_GROUPS } from "@/lib/site/nav";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () =>
  pageMeta({ title: "email rules you can trust, and undo", description: "Say what should happen to your email. The app does the tidying, asks before it sends, and can put things back.", path: "/" });

export default function HomePage() {
  return (
    <>
      <Hero wide title={<>Email rules you can trust, and <span className="site-mark">undo</span>.</>} lead="Say what should happen to your email. The app does the tidying, asks before it sends, and tells you why it did each thing.">
        <TryIt />
      </Hero>
      <div className="site-wrap" style={{ paddingBottom: "clamp(40px, 6vw, 72px)" }}>
        <div className="site-film"><ScenePlayer scene="film" controls /></div>
      </div>
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        <RuleSentence />
      </div>

      <section className="site-band" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="site-wrap">
          <h2 className="site-h2" style={{ maxWidth: "18em", marginBottom: "var(--s-5)" }}>You always know how far it will go</h2>
          <Promises />
          <p className="site-small" style={{ marginTop: "var(--s-4)" }}>
            The “never” list is in the code. No setting changes it. <Link href="/safety">How it stays safe</Link>
          </p>
        </div>
      </section>

      <div style={{ borderTop: "1px solid var(--line)", paddingBlock: "clamp(24px, 4vw, 48px)" }}>
        {FEATURE_GROUPS.map((group) => (
          <Band key={group.title} tight title={group.title} intro={group.line}>
            <LinkIndex items={group.features.map((feature) => ({ href: `/features/${feature.slug}`, name: feature.name, line: feature.line }))} />
          </Band>
        ))}
      </div>

      <Band deep title="Where it stands today" intro="Better to read this now than find out later.">
        <Ledger
          rows={[
            { term: "Works", detail: "Everything on this site, on the practice mailbox built into the app. It is covered by automated tests." },
            { term: "Not proven yet", detail: "Connecting a real Gmail or Outlook account. The connection is written, but it has not been run against a live mailbox." },
            { term: "Not there", detail: "Other mail services, phone apps, and languages other than English on the screens." },
            { term: "The AI", detail: <>In our own test it chose the right rule for 201 of 230 emails. <Link href="/accuracy">See all the results, including the poor ones</Link></> },
          ]}
        />
        <p style={{ marginTop: "var(--s-5)" }}>
          <Link href="/limits">The full list of what it cannot do</Link>
        </p>
      </Band>
    </>
  );
}
