import Link from "next/link";
import { FOOTER_GROUPS } from "@/lib/site/nav";

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="site-wrap site-foot-in">
        <div>
          <p style={{ fontWeight: 650 }}>Inbox app</p>
          <p className="site-small" style={{ marginTop: "var(--s-2)", maxWidth: "24em" }}>
            Email rules you can trust, and undo. This site sets no cookies while you read, and loads nothing from anywhere else.
          </p>
        </div>
        {FOOTER_GROUPS.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
