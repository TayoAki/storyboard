import Link from "next/link";
import type { ReactNode } from "react";
import { cx, Icon, type IconName } from "@/components/ui";
import { ARTICLES } from "@/content/help";
import { FEATURES } from "@/lib/site/nav";

/** The top of a public page: one h1, one paragraph, and whatever comes next. */
export function Hero({ title, lead, children, wide }: { title: ReactNode; lead?: ReactNode; children?: ReactNode; /** The big size, for the home page. */ wide?: boolean }) {
  return (
    <div className="site-wrap site-hero">
      <h1 className={wide ? "site-display" : "site-title"} style={{ maxWidth: wide ? "12em" : "17em" }}>
        {title}
      </h1>
      {lead && <p className="site-lead">{lead}</p>}
      {children}
    </div>
  );
}

/** A band of the page: its heading in the margin, its content beside it. */
export function Band({ title, intro, children, id, deep, tight }: { title: ReactNode; intro?: ReactNode; children: ReactNode; id?: string; deep?: boolean; /** One of several short bands that belong together: less air, no line between them. */ tight?: boolean }) {
  return (
    <section className={cx("site-band", deep && "site-deep", tight && "site-band-tight")} id={id}>
      <div className="site-wrap site-split">
        <div className="site-split-head">
          <h2 className="site-h2">{title}</h2>
          {intro && <p className="site-small">{intro}</p>}
        </div>
        <div>{children}</div>
      </div>
    </section>
  );
}

/** Pairs of a term and what is true about it. */
export function Ledger({ rows }: { rows: { term: ReactNode; detail: ReactNode }[] }) {
  return (
    <dl className="site-ledger">
      {rows.map((row, index) => (
        <div key={index}>
          <dt>{row.term}</dt>
          <dd>{row.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A list of links, each with a line about it. The whole row is the target. */
export function LinkIndex({ items }: { items: { href: string; name: string; line: string }[] }) {
  return (
    <ul className="site-ledger site-index">
      {items.map((item) => (
        <li key={item.href}>
          <Link href={item.href}>{item.name}</Link>
          <p>{item.line}</p>
        </li>
      ))}
    </ul>
  );
}

export function TickList({ items, icon = "check" }: { items: ReactNode[]; icon?: IconName }) {
  return (
    <ul>
      {items.map((item, index) => (
        <li key={index}>
          <Icon name={icon} size={18} />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the app does by itself, asks about, and never does. The same three lists the guided setup shows. */
export function Promises() {
  return (
    <div className="site-promises">
      <section className="site-promise">
        <h3 className="site-h3">Does by itself</h3>
        <TickList items={["Labels, stars, archives and files email", "Marks email as read or as spam", "Writes a reply and leaves it in your drafts", "Shows an Undo button for each of these"]} />
      </section>
      <section className="site-promise">
        <h3 className="site-h3">Asks you first</h3>
        <TickList icon="clock" items={["Sending, forwarding or replying, unless you allowed that rule to send your own fixed text", "Emails from a rule the AI picked, unless you turn on auto mode", "Anything the AI was not sure about", "Everything a rule does, if you set it to “Ask me first”"]} />
      </section>
      <section className="site-promise site-promise-deep">
        <h3 className="site-h3">Never does</h3>
        <TickList icon="close" items={["Delete an email you received", "Send words the AI wrote without you approving them", "Open a link from an email"]} />
      </section>
    </div>
  );
}

/** The parts every feature page shares: title, a working example, how it goes, what to know first, and where to read more. */
export function FeaturePage({ slug, title, lead, demo, how, know, help }: { slug: string; title: ReactNode; lead: ReactNode; demo: ReactNode; how: ReactNode; know: { term: ReactNode; detail: ReactNode }[]; /** Help article slugs. */ help: string[] }) {
  const index = FEATURES.findIndex((feature) => feature.slug === slug);
  const next = FEATURES[(index + 1) % FEATURES.length]!;
  const articles = help.flatMap((id) => ARTICLES.find((article) => article.slug === id) ?? []);
  return (
    <>
      <Hero title={title} lead={lead} />
      <div className="site-wrap" style={{ paddingBottom: "clamp(40px, 6vw, 72px)" }}>{demo}</div>
      <section className="site-band" style={{ borderTop: "1px solid var(--line)" }}>
        <div className="site-wrap site-split">
          <h2 className="site-h2">How it works</h2>
          <div className="site-prose">{how}</div>
        </div>
      </section>
      <Band title="Good to know first" intro="Limits, stated before you find them.">
        <Ledger rows={know} />
      </Band>
      <section className="site-band">
        <div className="site-wrap site-split">
          <div>
            <h2 className="site-h3">Read more</h2>
            <ul className="site-links">
              {articles.map((article) => (
                <li key={article.slug}>
                  <Link href={`/help/${article.slug}`}>{article.title}</Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="site-small">Next</p>
            <Link href={`/features/${next.slug}`} className="site-h2" style={{ display: "inline-block" }}>
              {next.name}
            </Link>
            <p className="site-lead" style={{ marginTop: "var(--s-2)" }}>{next.line}</p>
          </div>
        </div>
      </section>
    </>
  );
}

