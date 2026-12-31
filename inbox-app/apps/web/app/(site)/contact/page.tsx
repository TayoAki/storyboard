import Link from "next/link";
import { Band, Hero, LinkIndex } from "@/components/site/parts";
import { contactEmail, pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Contact", description: "How to reach the people who run this installation, and what to try first.", path: "/contact" });

export default function ContactPage() {
  const email = contactEmail();
  return (
    <>
      <Hero title="Contact">
        {email ? (
          <p className="site-lead">Write to <a href={`mailto:${email}`} style={{ color: "var(--ink)", overflowWrap: "anywhere" }}>{email}</a>. A person reads it.</p>
        ) : (
          <p className="site-lead">Whoever runs this installation has not set a contact address yet. If someone gave you access, ask them.</p>
        )}
      </Hero>
      <Band title="Often quicker">
        <LinkIndex
          items={[
            { href: "/help/rule-did-not-match", name: "A rule missed an email", line: "See each rule in order, and why it matched or did not." },
            { href: "/help/email-not-handled", name: "Nothing happens to new email", line: "How to tell whether the background worker is running." },
            { href: "/help/when-something-fails", name: "Something failed", line: "Which failures are safe to try again." },
            { href: "/status", name: "Is it down?", line: "The state of this installation right now." },
          ]}
        />
      </Band>
      <Band title="If you write">
        <div className="site-prose">
          <p>Say what you did, what you expected, and what happened. The time helps, and so does the name of the rule.</p>
          <p>Leave out passwords, API keys and the contents of private emails. Nobody needs them to help you.</p>
          <p>Reporting a security problem? Read <Link href="/security">the security page</Link> first.</p>
        </div>
      </Band>
    </>
  );
}
