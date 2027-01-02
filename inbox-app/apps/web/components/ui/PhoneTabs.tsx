"use client";

import Link from "next/link";
import { Icon, type IconName } from "./Icon";
import { NavCount } from "./Nav";
import type { ShellBadges } from "./nav-model";

const TABS: { href: string; label: string; icon: IconName; badge?: string }[] = [
  { href: "/", label: "Today", icon: "home" },
  { href: "/mail", label: "Mail", icon: "inbox", badge: "mail" },
  { href: "/assistant", label: "Chat", icon: "chat" },
  { href: "/review", label: "Review", icon: "check-circle", badge: "review" },
];

/** The bar at the bottom of a phone: the four places people go most, and everything else behind Menu. Hidden on wide screens. */
export function PhoneTabs({ pathname, badges, menuOpen, onMenu }: { pathname: string; badges: ShellBadges; menuOpen: boolean; onMenu: () => void }) {
  const here = (href: string) => pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
  const elsewhere = !TABS.some((tab) => here(tab.href));
  return (
    <nav className="ui-phone-tabs" aria-label="Main places">
      {TABS.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={here(tab.href) ? "page" : undefined}>
          <Icon name={tab.icon} size={22} /><span>{tab.label}</span>
          {tab.badge && <NavCount badge={badges[tab.badge]} />}
        </Link>
      ))}
      <button type="button" aria-haspopup="dialog" aria-expanded={menuOpen} data-here={elsewhere || undefined} onClick={onMenu}><Icon name="menu" size={22} /><span>Menu</span></button>
    </nav>
  );
}
