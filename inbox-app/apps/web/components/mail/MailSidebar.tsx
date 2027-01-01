"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { badgeText, Icon, Kbd, Tooltip, useNavBadges, useShell, type IconName } from "@/components/ui";
import { ColorDot } from "@/components/calendar/Views";
import { CategoryDot, LabelDot } from "./LabelChip";
import { useMailOverview } from "./mail-overview";
import { COMPOSE, filtersFromParams, mailHref, VIEWS, type MailFilters } from "./types";
import "./mail.css";

type Part = "more" | "projects" | "categories" | "labels";
const FOLDED = "mail-sidebar";
const OTHER_SCREENS = [
  { href: "/mail/snoozed", label: "Snoozed", icon: "clock" },
  { href: "/mail/compose/outbox", label: "Outbox", icon: "send" },
  { href: "/mail/focus", label: "Focus", icon: "eye" },
  { href: "/mail/all", label: "All mailboxes", icon: "grid" },
] as const;

/** The mailbox's side of the sidebar: write, the inbox, the other folders, the pinned projects, the categories of senders, the labels, and its settings. Every entry is a real link. */
export function MailSidebar({ canWrite }: { canWrite: boolean }) {
  const pathname = usePathname() ?? "";
  const params = useSearchParams();
  const { rail, closeMenu } = useShell();
  const badges = useNavBadges();
  const overview = useMailOverview();
  const inList = pathname === "/mail";
  const filters = inList ? filtersFromParams(params) : null;
  const [open, setOpen] = useState<Record<Part, boolean>>({ more: false, projects: true, categories: true, labels: true });
  useEffect(() => {
    try {
      setOpen((current) => ({ ...current, ...(JSON.parse(localStorage.getItem(FOLDED) ?? "{}") as Partial<Record<Part, boolean>>) }));
    } catch {
      // Unreadable: the usual state.
    }
  }, []);
  const toggle = (part: Part) => {
    const next = { ...open, [part]: !open[part] };
    setOpen(next);
    localStorage.setItem(FOLDED, JSON.stringify(next));
  };

  const link = (href: string, label: string, icon: ReactNode, current: boolean, options: { count?: number; strong?: boolean; filters?: MailFilters } = {}) => {
    const body = (
      <Link
        href={href} className="ui-nav-link" aria-current={current ? "page" : undefined}
        onClick={(event: MouseEvent) => {
          closeMenu();
          // Inside the mail screen only the list changes, so the page stays.
          if (!inList || !options.filters || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          window.history.pushState(null, "", href);
        }}
      >
        {icon}
        <span className="ui-nav-label">{label}</span>
        {options.count ? <span className={options.strong ? "ui-nav-count ui-nav-count-info" : "mail-side-count"}>{badgeText(options.count)}<span className="ui-sr-only"> unread</span></span> : null}
      </Link>
    );
    return <li key={href}>{rail ? <Tooltip decorative placement="right" content={label}>{body}</Tooltip> : body}</li>;
  };
  const icon = (name: IconName) => <Icon name={name} />;
  const view = (target: MailFilters, label: string, name: IconName, count?: number) =>
    link(mailHref(target), label, icon(name), !!filters && filters.view === target.view && !filters.label && !filters.category, { count, strong: true, filters: target });

  const unread = overview?.unread ?? badges.mail?.count ?? 0;
  const others = VIEWS.filter((entry) => entry.id !== "inbox");
  const inMore = (filters && filters.view !== "inbox" && !filters.label && !filters.category) || OTHER_SCREENS.some((entry) => pathname === entry.href);
  const showMore = open.more || rail || inMore;
  const labels = overview?.labels ?? [];
  const projects = overview?.projects ?? [];
  const categories = overview?.categories ?? [];
  const heading = (part: Part, text: string, shown: boolean, extra?: ReactNode) => (
    <div className="mail-side-heading">
      <button type="button" aria-expanded={shown} onClick={() => toggle(part)}><span>{text}</span><Icon name={shown ? "chevron-down" : "chevron-right"} size={14} /></button>
      {extra}
    </div>
  );

  return (
    <div className={rail ? "ui-nav ui-nav-rail mail-side" : "ui-nav mail-side"}>
      {canWrite && (
        <Link href={COMPOSE.fresh("/mail")} className="mail-side-write" aria-label="Write an email" title="Write an email" onClick={closeMenu}>
          <Icon name="edit" size={16} />{!rail && <><span>Write</span><Kbd>C</Kbd></>}
        </Link>
      )}
      <ul>{view({ view: "inbox" }, "Inbox", "inbox", unread)}</ul>
      <div>
        {!rail && heading("more", "More", !!showMore)}
        {showMore && (
          <ul>
            {others.map((entry) => view({ view: entry.id }, entry.label, entry.icon))}
            {OTHER_SCREENS.map((entry) => link(entry.href, entry.label, icon(entry.icon), pathname === entry.href))}
          </ul>
        )}
      </div>
      {!rail && (
        <div>
          {heading("projects", "Projects", open.projects, <Link href="/projects" onClick={closeMenu}>See all<span className="ui-sr-only"> projects</span></Link>)}
          {open.projects && (projects.length === 0
            ? overview && <p className="ui-muted mail-side-none">None pinned. <Link href="/projects" onClick={closeMenu}>Choose some</Link></p>
            : <ul>{projects.map((project) => link(`/projects/${encodeURIComponent(project.id)}`, project.name, <span className="mail-project-dot"><ColorDot color={project.color} /></span>, pathname === `/projects/${project.id}`, { count: project.unread }))}</ul>)}
        </div>
      )}
      {!rail && (
        <div>
          {heading("categories", "Categories", open.categories, <Link href="/categories" onClick={closeMenu}>Edit<span className="ui-sr-only"> the categories</span></Link>)}
          {open.categories && (categories.length === 0
            ? overview && <p className="ui-muted mail-side-none">None yet. <Link href="/cleanup" onClick={closeMenu}>Sort your senders</Link></p>
            : (
              <ul>
                {categories.map((category) => link(mailHref({ view: "all", category: category.id }), category.name, <CategoryDot color={category.color} />, filters?.category === category.id, { count: category.unread, filters: { view: "all", category: category.id } }))}
              </ul>
            ))}
        </div>
      )}
      {!rail && (
        <div>
          {heading("labels", "Labels", open.labels, <Link href="/mail/labels" onClick={closeMenu}>See all</Link>)}
          {open.labels && (labels.length === 0
            ? overview && <p className="ui-muted mail-side-none">None yet. Press L on an email to add one.</p>
            : (
              <ul>
                {labels.map((label) => link(mailHref({ view: "all", label }), label, <LabelDot name={label} />, filters?.label === label, { count: overview?.unreadByLabel[label], filters: { view: "all", label } }))}
              </ul>
            ))}
        </div>
      )}
      <ul className="ui-nav-pinned">{link("/mail/settings", "Settings", icon("settings"), pathname.startsWith("/mail/settings"))}</ul>
    </div>
  );
}
