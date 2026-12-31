"use client";

import Link from "next/link";
import { Icon, Row, useNavBadges } from "@/components/ui";
import { mailHref, VIEWS, type MailFilters } from "./types";

type Props = { filters: MailFilters; labels: string[]; onGo: (filters: MailFilters) => void };

/** The views and labels of the mailbox. Each entry is a real link, so it can be opened in a new tab or bookmarked. */
export function FolderPane({ filters, labels, onGo }: Props) {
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
        style={{
          display: "flex", alignItems: "center", gap: "var(--s-2)", padding: "6px var(--s-3)", borderRadius: "var(--radius-sm)", textDecoration: "none", color: "var(--ink)",
          background: current ? "var(--panel-2)" : "transparent", fontWeight: current ? 600 : 400, boxShadow: current ? "inset 3px 0 0 var(--accent)" : undefined,
        }}
      >
        <Icon name={icon} size={16} />
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>
        {count ? <span className="ui-muted" aria-label={`${count} unread`}>{count}</span> : null}
      </a>
    </li>
  );
  const list = { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 2 } as const;
  const more = [
    { href: "/mail/snoozed", label: "Snoozed", icon: "clock" },
    { href: "/mail/all", label: "All mailboxes", icon: "grid" },
    { href: "/mail/focus", label: "Focus", icon: "zap" },
    { href: "/mail/search", label: "Search", icon: "search" },
    { href: "/mail/settings", label: "Mail settings", icon: "settings" },
  ] as const;
  return (
    <nav aria-label="Mailbox views" style={{ padding: "var(--s-2)", display: "grid", gap: "var(--s-3)", alignContent: "start" }}>
      <ul style={list}>{VIEWS.map((view) => entry({ view: view.id }, view.label, view.icon, filters.view === view.id && !filters.label, view.id === "inbox" ? unread : undefined))}</ul>
      <ul style={list}>
        {more.map((link) => (
          <li key={link.href}>
            <Link href={link.href} style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", padding: "6px var(--s-3)", borderRadius: "var(--radius-sm)", textDecoration: "none", color: "var(--ink)" }}><Icon name={link.icon} size={16} />{link.label}</Link>
          </li>
        ))}
      </ul>
      <div>
        <Row gap={2} nowrap style={{ padding: "0 var(--s-3) var(--s-1)", justifyContent: "space-between" }}>
          <span className="ui-muted" style={{ fontWeight: 600 }}>Labels</span>
          <Link href="/mail/labels" className="ui-muted">See all</Link>
        </Row>
        {labels.length === 0 ? (
          <p className="ui-muted" style={{ padding: "0 var(--s-3)", margin: 0 }}>No labels yet. Press l on a conversation to add one.</p>
        ) : (
          <ul style={list}>{labels.map((label) => entry({ view: "all", label }, label, "tag", filters.label === label))}</ul>
        )}
      </div>
    </nav>
  );
}
