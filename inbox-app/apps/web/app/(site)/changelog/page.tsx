import Link from "next/link";
import { Hero } from "@/components/site/parts";
import { RELEASES } from "@/content/changelog";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Changes", description: "What was added to the app, newest first.", path: "/changelog" });

const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default function ChangelogPage() {
  return (
    <>
      <Hero title="What changed" lead="The newest first. Each entry was merged on the date beside it." />
      {RELEASES.map((release) => (
        <section className="site-band" id={release.id} key={release.id} style={{ borderTop: "1px solid var(--line)" }}>
          <div className="site-wrap site-split">
            <p className="site-small"><time dateTime={release.date}>{day(release.date)}</time></p>
            <div className="site-prose">
              <h2 className="site-h2">{release.title}</h2>
              <p>{release.summary}</p>
              <ul>
                {release.added.map((item) => <li key={item.text}>{item.href ? <Link href={item.href}>{item.text}</Link> : item.text}</li>)}
              </ul>
            </div>
          </div>
        </section>
      ))}
    </>
  );
}
