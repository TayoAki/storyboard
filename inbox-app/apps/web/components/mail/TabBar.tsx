"use client";

import Link from "next/link";
import { IfMay } from "./Rights";
import { mailHref, type MailFilters } from "./types";

export type InboxTab = { id: string; name: string };

/** The inbox split into the user's own tabs, with "Everything" first and what is left over last. Each is a real link. */
export function TabBar({ tabs, filters, onGo }: { tabs: InboxTab[]; filters: MailFilters; onGo: (filters: MailFilters) => void }) {
  if (tabs.length === 0 || filters.view !== "inbox" || filters.label) return null;
  const all = [{ id: "", name: "Everything" }, ...tabs, { id: "other", name: "Everything else" }];
  return (
    <nav aria-label="Inbox tabs" className="mail-tabs">
      {all.map((tab) => {
        const target: MailFilters = { ...filters, tab: tab.id || undefined };
        const current = (filters.tab ?? "") === tab.id;
        return (
          <a
            key={tab.id} href={mailHref(target)} aria-current={current ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onGo(target);
            }}
          >
            {tab.name}
          </a>
        );
      })}
      <IfMay need="act"><Link href="/mail/tabs" className="mail-tabs-edit">Edit tabs</Link></IfMay>
    </nav>
  );
}
