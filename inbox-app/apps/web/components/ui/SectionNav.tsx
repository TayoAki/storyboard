"use client";

import { usePathname } from "next/navigation";
import { LinkButton } from "./Button";
import { Row } from "./Layout";
import { currentHref } from "./nav-model";

export type SectionLink = { href: string; label: string; count?: number };

/** Links between the screens of one area, under its page header. Marks the current one by itself. */
export function SectionNav({ label, links }: { /** Names the group for screen readers, e.g. "People". */ label: string; links: readonly SectionLink[] }) {
  const current = currentHref([...links], usePathname());
  return (
    <nav aria-label={label} className="ui-section-nav" style={{ marginBottom: "var(--s-5)" }}>
      <Row gap={2}>
        {links.map((link) => (
          <LinkButton key={link.href} href={link.href} size="sm" variant={link.href === current ? "secondary" : "ghost"} aria-current={link.href === current ? "page" : undefined}>
            {link.label}
            {link.count ? <span className="ui-muted"> {link.count}</span> : null}
          </LinkButton>
        ))}
      </Row>
    </nav>
  );
}
