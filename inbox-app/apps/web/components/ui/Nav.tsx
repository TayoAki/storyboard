"use client";

import Link from "next/link";
import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { cx } from "./cx";
import { Tooltip } from "./Floating";
import { Icon } from "./Icon";
import { badgeText, currentHref, foldGroup, groupNav, splitNav, surfacedSubs, sideOf, type ShellBadge, type ShellBadges, type ShellNavItem } from "./nav-model";

/** The count beside a screen's name. Read aloud as "3 waiting for your approval". Renders nothing for zero. */
export function NavCount({ badge, className }: { badge: ShellBadge | undefined; className?: string }) {
  if (!badge || badge.count <= 0) return null;
  return (
    <span className={cx("ui-nav-count", `ui-nav-count-${badge.tone}`, className)}>
      {badgeText(badge.count)}
      <span className="ui-sr-only"> {badge.label}</span>
    </span>
  );
}

export type NavListProps = {
  items: ShellNavItem[];
  pathname: string;
  /** Group headings in display order (NAV_GROUPS). Groups not listed come last. */
  groupOrder?: readonly string[];
  badges?: ShellBadges;
  /** Names of folded groups. A folded group still shows the current screen. */
  collapsed?: string[];
  /** Makes the headings buttons that fold and unfold their group. */
  onToggleGroup?: (name: string) => void;
  /** Icon-only: labels become tooltips, headings become dividers, nothing is folded. */
  rail?: boolean;
  onNavigate?: () => void;
  /** Headings that are always shown, open. */
  mainGroups?: readonly string[];
  /** With `onToggleMore`: the other screens stay behind one "Tools" button until it is open. */
  more?: boolean;
  onToggleMore?: () => void;
  /** Opens the search that lists every screen, offered below the Tools. */
  onFind?: () => void;
};

/**
 * The list of screens under their headings, for the sidebar and the phone
 * menu. Up/Down arrows, Home and End move between entries; Left/Right fold and
 * unfold a heading.
 */
export function NavList({ items, pathname, groupOrder, badges = {}, collapsed = [], onToggleGroup, rail = false, onNavigate, mainGroups, more = true, onToggleMore, onFind }: NavListProps) {
  const root = useRef<HTMLDivElement>(null);
  const base = useId();
  const listed = items.filter((item) => !item.sub);
  // Screens left out of the list still count as the open one, except the mailbox's own, which have their side.
  const current = currentHref(items.filter((item) => !item.sub || item.under || sideOf(item.href) === "assistant"), pathname);
  const split = splitNav(listed, current, badges, mainGroups);
  const unlisted = onToggleMore ? surfacedSubs(items, current, badges) : [];
  const open = more || !onToggleMore;

  // Keep the current screen in view when the list is longer than the sidebar. Only the sidebar (or the phone
  // menu) scrolls, never the page: scrollIntoView would also move the page when the list sits in the content.
  useEffect(() => {
    const link = root.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const scroller = root.current?.closest<HTMLElement>(".ui-sidebar-nav, .ui-dialog-body");
    if (!link || !scroller) return;
    const box = scroller.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    if (at.top < box.top) scroller.scrollTop -= box.top - at.top + 8;
    else if (at.bottom > box.bottom) scroller.scrollTop += at.bottom - box.bottom + 8;
  }, [current, rail, collapsed.length, open]);

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const stops = Array.from(root.current?.querySelectorAll<HTMLElement>("a[href], button") ?? []);
    const index = stops.indexOf(target);
    if (index < 0) return;
    const group = target.dataset.navGroup;
    let to: number | null = null;
    if (event.key === "ArrowDown") to = Math.min(stops.length - 1, index + 1);
    else if (event.key === "ArrowUp") to = Math.max(0, index - 1);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = stops.length - 1;
    else if (group && onToggleGroup && ((event.key === "ArrowLeft" && !collapsed.includes(group)) || (event.key === "ArrowRight" && collapsed.includes(group)))) onToggleGroup(group);
    else return;
    event.preventDefault();
    if (to !== null) stops[to]?.focus();
  };

  const entry = (item: ShellNavItem) => {
    const badge = item.badge ? badges[item.badge] : undefined;
    const link = (
      <Link href={item.href} className="ui-nav-link" aria-current={item.href === current ? "page" : undefined} onClick={onNavigate}>
        <Icon name={item.icon ?? "dot"} />
        <span className="ui-nav-label">{item.label}</span>
        <NavCount badge={badge} />
      </Link>
    );
    return (
      <li key={item.href}>
        {rail ? (
          <Tooltip decorative placement="right" content={badge && badge.count > 0 ? `${item.label} · ${badgeText(badge.count)} ${badge.label}` : item.label}>
            {link}
          </Tooltip>
        ) : (
          link
        )}
      </li>
    );
  };
  const groups = onToggleMore ? [] : groupNav(listed, groupOrder);
  const moreButton = onToggleMore && split.rest.length > 0 && (
    <button type="button" className="ui-nav-link ui-nav-more" aria-expanded={open} onClick={onToggleMore}>
      <Icon name={open ? "chevron-down" : "chevron-right"} />
      <span className="ui-nav-label">Tools</span>
      {!open && split.hiddenCount > 0 && (
        <span className="ui-nav-count">
          {badgeText(split.hiddenCount)}
          <span className="ui-sr-only"> to look at on the other screens</span>
        </span>
      )}
    </button>
  );

  return (
    <div ref={root} className={cx("ui-nav", rail && "ui-nav-rail")} onKeyDown={onKeyDown}>
      {onToggleMore && (
        <>
          {groupNav(split.daily, groupOrder).map((group) => (
            <div key={`main-${group.name ?? ""}`} className="ui-nav-group" role={group.name ? "group" : undefined} aria-label={group.name ?? undefined}>
              {group.name && <h3 className="ui-nav-heading ui-nav-heading-static"><span className="ui-nav-heading-text">{group.name}</span></h3>}
              <ul>{group.items.map(entry)}</ul>
            </div>
          ))}
          <div className="ui-nav-group">
            <ul>
              <li>{rail && moreButton ? <Tooltip decorative placement="right" content="Tools">{moreButton}</Tooltip> : moreButton}</li>
              {(open ? split.rest : split.surfaced).map(entry)}
              {unlisted.map(entry)}
              {open && onFind && (
                <li>
                  <button type="button" className="ui-nav-link ui-nav-more" aria-haspopup="dialog" onClick={onFind}>
                    <Icon name="search" />
                    <span className="ui-nav-label">Find any page</span>
                  </button>
                </li>
              )}
            </ul>
          </div>
        </>
      )}
      {groups.map((group, position) => {
        const folded = !rail && group.name !== null && collapsed.includes(group.name);
        const fold = folded ? foldGroup(group, current, badges) : null;
        const shown = fold ? fold.shown : group.items;
        const headingId = `${base}-h${position}`;
        const listId = `${base}-l${position}`;
        return (
          <div key={group.name ?? ""} className="ui-nav-group" role={group.name ? "group" : undefined} aria-labelledby={group.name ? headingId : undefined}>
            {group.name &&
              (onToggleGroup && !rail ? (
                <h3 className="ui-nav-heading">
                  <button type="button" id={headingId} data-nav-group={group.name} aria-expanded={!folded} aria-controls={listId} onClick={() => onToggleGroup(group.name!)}>
                    <Icon name="chevron-right" size={12} className="ui-nav-arrow" />
                    <span className="ui-nav-heading-text">{group.name}</span>
                    {fold && fold.hiddenCount > 0 && (
                      <span className="ui-nav-count">
                        {badgeText(fold.hiddenCount)}
                        <span className="ui-sr-only"> to look at in this group</span>
                      </span>
                    )}
                  </button>
                </h3>
              ) : (
                <h3 className="ui-nav-heading ui-nav-heading-static" id={headingId}>
                  <span className="ui-nav-heading-text">{group.name}</span>
                </h3>
              ))}
            <ul id={listId}>
              {shown.map(entry)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
