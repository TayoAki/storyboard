"use client";

import Link from "next/link";
import { badgeText, Icon } from "@/components/ui";
import { useMailOverview } from "./mail-overview";
import { IfMay } from "./Rights";
import { mailHref, type MailFilters } from "./types";

export type InboxTab = { id: string; name: string };
type Entry = { key: string; name: string; target: MailFilters };

/** The tabs of the inbox in order: everything, the unread, the user's own, and what none of those has. None for the other views. */
export function inboxTabs(tabs: InboxTab[], filters: MailFilters): Entry[] {
  if (filters.view !== "inbox" || filters.label || filters.category) return [];
  const target = (change: Partial<MailFilters>): MailFilters => ({ view: "inbox", q: filters.q, ...change });
  return [
    { key: "all", name: "All", target: target({}) },
    { key: "unread", name: "Unread", target: target({ unread: true }) },
    ...tabs.map((tab) => ({ key: tab.id, name: tab.name, target: target({ tab: tab.id }) })),
    ...(tabs.length > 0 ? [{ key: "other", name: "Other", target: target({ tab: "other" }) }] : []),
  ];
}
export const currentTab = (filters: MailFilters) => filters.tab ?? (filters.unread ? "unread" : "all");

/** The inbox split into tabs, each with how much is in it, and a way to add one. Each is a real link. */
export function TabBar({ tabs, filters, onGo }: { tabs: InboxTab[]; filters: MailFilters; onGo: (filters: MailFilters) => void }) {
  const overview = useMailOverview();
  const entries = inboxTabs(tabs, filters);
  if (entries.length === 0) return null;
  const count = (key: string) => (overview ? (key === "all" ? overview.all : key === "unread" ? overview.unread : overview.tabs[key]) : undefined);
  return (
    <nav aria-label="Inbox tabs" className="mail-tabs">
      <div>
        {entries.map(({ key, name, target }) => (
          <a
            key={key} href={mailHref(target)} aria-current={currentTab(filters) === key ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onGo(target);
            }}
          >
            {name}{count(key) ? <span className="mail-tab-count"> {badgeText(count(key)!)}</span> : null}
          </a>
        ))}
      </div>
      <IfMay need="act"><Link href="/mail/tabs" className="mail-tabs-edit" aria-label="Add or change tabs" title="Add or change tabs"><Icon name="plus" size={16} /></Link></IfMay>
    </nav>
  );
}
