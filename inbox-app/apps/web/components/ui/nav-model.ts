import type { IconName } from "./Icon";

/** Pure navigation helpers shared by the sidebar, the phone menu and the layout. No React, so they can be unit-tested. */

export type ShellNavItem = { href: string; label: string; group?: string; icon?: IconName; badge?: string; /** Reached from another screen: not in the sidebar, only in the command palette. */ sub?: true; /** At the bottom of the sidebar. */ pinned?: true; /** A part of this other screen, which is then the one marked in the sidebar. */ under?: string };
export type ShellBadge = { count: number; label: string; tone: "warn" | "bad" | "info" };
export type ShellBadges = Partial<Record<string, ShellBadge>>;
/** What the user chose for the sidebar: which groups are folded, whether it is the narrow icon rail, and whether the screens under "Tools" are shown. */
export type NavPrefs = { collapsed: string[]; rail: boolean; more: boolean };

export const NAV_PREFS_COOKIE = "ui-nav";
export const DEFAULT_NAV_PREFS: NavPrefs = { collapsed: [], rail: false, more: false };

/** Reads the cookie value written by serializeNavPrefs. Anything unreadable gives the defaults. */
export function parseNavPrefs(value: string | undefined | null): NavPrefs {
  if (!value) return DEFAULT_NAV_PREFS;
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(value));
    if (!raw || typeof raw !== "object") return DEFAULT_NAV_PREFS;
    const { c, r, m } = raw as { c?: unknown; r?: unknown; m?: unknown };
    const collapsed = Array.isArray(c) ? [...new Set(c.filter((name): name is string => typeof name === "string" && name.length <= 60))].slice(0, 30) : [];
    return { collapsed, rail: r === 1 || r === true, more: m === 1 };
  } catch {
    return DEFAULT_NAV_PREFS;
  }
}

export function serializeNavPrefs(prefs: NavPrefs): string {
  return encodeURIComponent(JSON.stringify({ c: prefs.collapsed, r: prefs.rail ? 1 : 0, ...(prefs.more ? { m: 1 } : {}) }));
}

/** True when `href` is the screen at `pathname`, or one of its sub-pages. */
export function isCurrent(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The one item to mark as current: the longest href that matches, so /replies/settings wins over /replies. */
export function currentHref(items: { href: string; under?: string }[], pathname: string): string | null {
  let best: { href: string; under?: string } | null = null;
  for (const item of items) if (isCurrent(pathname, item.href) && (best === null || item.href.length > best.href.length)) best = item;
  return best ? (best.under ?? best.href) : null;
}

export type NavGroupModel = { name: string | null; items: ShellNavItem[] };

/**
 * Items under their headings. Ungrouped items come first; then the groups in
 * `order`; then any group not listed there, in the order it first appears.
 */
export function groupNav(items: ShellNavItem[], order: readonly string[] = []): NavGroupModel[] {
  const byName = new Map<string | null, ShellNavItem[]>();
  for (const item of items) {
    const name = item.group ?? null;
    const list = byName.get(name);
    if (list) list.push(item);
    else byName.set(name, [item]);
  }
  const names: (string | null)[] = [];
  if (byName.has(null)) names.push(null);
  for (const name of order) if (byName.has(name) && !names.includes(name)) names.push(name);
  for (const name of byName.keys()) if (!names.includes(name)) names.push(name);
  return names.map((name) => ({ name, items: byName.get(name)! }));
}

/** What a folded group still shows: the current screen (never hidden), and the total of the counts it is hiding. */
export function foldGroup(group: NavGroupModel, current: string | null, badges: ShellBadges): { shown: ShellNavItem[]; hiddenCount: number } {
  const shown = group.items.filter((item) => item.href === current);
  const hiddenCount = group.items.filter((item) => item.href !== current).reduce((sum, item) => sum + (item.badge ? (badges[item.badge]?.count ?? 0) : 0), 0);
  return { shown, hiddenCount };
}

/** Which side of the app an address belongs to: the mailbox itself, or what the assistant does with it. */
export const sideOf = (pathname: string): "mail" | "assistant" => (isCurrent(pathname, "/mail") ? "mail" : "assistant");

/**
 * The sidebar with "Tools" closed: the everyday screens (no heading, or one of `main`), and of the others only
 * the one that is open and those where something went wrong.
 */
export function splitNav(items: ShellNavItem[], current: string | null, badges: ShellBadges, main: readonly string[] = []): { daily: ShellNavItem[]; surfaced: ShellNavItem[]; rest: ShellNavItem[]; hiddenCount: number } {
  const everyday = (item: ShellNavItem) => !item.group || main.includes(item.group);
  const daily = items.filter(everyday);
  const rest = items.filter((item) => !everyday(item));
  const badge = (item: ShellNavItem) => (item.badge ? badges[item.badge] : undefined);
  const surfaced = rest.filter((item) => item.href === current || (badge(item)?.tone === "bad" && badge(item)!.count > 0));
  return { daily, surfaced, rest, hiddenCount: rest.filter((item) => !surfaced.includes(item)).reduce((sum, item) => sum + (badge(item)?.count ?? 0), 0) };
}

/** Screens left out of the sidebar that show there all the same: the open one, and those with something to look at. */
export const surfacedSubs = (items: ShellNavItem[], current: string | null, badges: ShellBadges): ShellNavItem[] =>
  items.filter((item) => {
    if (!item.sub || item.under || sideOf(item.href) === "mail") return false;
    const badge = item.badge ? badges[item.badge] : undefined;
    return item.href === current || (badge !== undefined && badge.count > 0 && badge.tone !== "info");
  });

/** "7", "99+". */
export const badgeText = (count: number): string => (count > 99 ? "99+" : String(count));
