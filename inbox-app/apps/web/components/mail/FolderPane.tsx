"use client";

import Link from "next/link";
import { Icon, Row, useNavBadges } from "@/components/ui";
import { mailHref, VIEWS, type MailFilters } from "./types";

type Props = { filters: MailFilters; labels: string[]; onGo: (filters: MailFilters) => void; /** Below the main links, which have the inbox already. */ inSidebar?: boolean };

/** The views and labels of the mailbox. Each entry is a real link, so it can be opened in a new tab or bookmarked. */
export function FolderPane({ filters, labels, onGo, inSidebar }: Props) {
  const unread = useNavBadges().mail?.count ?? 0;
  const entry = (target: MailFilters, text: string, icon: Parameters<typeof Icon>[0]["name"], current: boolean, count?: number) => (
    <li key={`${target.view}:${target.label ?? ""}`}>
      <a
        href={mailHref(target)}
        aria-current={current ? "page" : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onGo(target);
        }}
        className="ui-nav-link"
      >
        <Icon name={icon} />
        <span className="ui-nav-label">{text}</span>
        {count ? <span className="ui-muted" aria-label={`${count} unread`}>{count}</span> : null}
      </a>
    </li>
  );
  const more = [
    { href: "/mail/snoozed", label: "Snoozed", icon: "clock" },
    { href: "/mail/all", label: "All mailboxes", icon: "grid" },
    { href: "/mail/focus", label: "Focus", icon: "zap" },
    { href: "/mail/search", label: "Search", icon: "search" },
    { href: "/mail/settings", label: "Mail settings", icon: "settings" },
  ] as const;
  return (
    <div role="group" aria-label="Mailbox views" className={inSidebar ? "ui-nav mail-folders" : "ui-nav mail-folders mail-folders-pane"}>
      <ul>
        {VIEWS.filter((view) => !inSidebar || view.id !== "inbox").map((view) => entry({ view: view.id }, view.label, view.icon, filters.view === view.id && !filters.label, view.id === "inbox" ? unread : undefined))}
        {more.map((link) => <li key={link.href}><Link href={link.href} className="ui-nav-link"><Icon name={link.icon} /><span className="ui-nav-label">{link.label}</span></Link></li>)}
      </ul>
      <div>
        <Row gap={2} nowrap justify="between" className="ui-nav-heading ui-nav-heading-static">
          <span>Labels</span>
          <Link href="/mail/labels">See all</Link>
        </Row>
        {labels.length === 0 ? (
          <p className="ui-muted" style={{ padding: "0 var(--s-2)" }}>No labels yet. Press l on a conversation to add one.</p>
        ) : (
          <ul>{labels.map((label) => entry({ view: "all", label }, label, "tag", filters.label === label))}</ul>
        )}
      </div>
    </div>
  );
}
