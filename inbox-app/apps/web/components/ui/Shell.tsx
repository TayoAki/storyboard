"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { ConfirmProvider } from "./Confirm";
import { Avatar } from "./Data";
import { Drawer } from "./Dialog";
import { Badge } from "./Feedback";
import { DropdownMenu } from "./Floating";
import { Icon } from "./Icon";
import { ToastProvider } from "./Toast";

export type ShellNavItem = { href: string; label: string; group?: string; icon?: string };
export type ShellAccount = { email: string; provider: string } | null;

type ThemeChoice = "light" | "dark" | "system";
/** Light / dark / match-the-system menu. The choice is kept in localStorage under "theme". */
export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  useEffect(() => {
    const read = () => {
      const saved = document.documentElement.getAttribute("data-theme");
      setChoice(saved === "light" || saved === "dark" ? saved : "system");
    };
    read();
    window.addEventListener("ui-theme", read);
    return () => window.removeEventListener("ui-theme", read);
  }, []);
  const choose = (next: ThemeChoice) => {
    setChoice(next);
    try {
      if (next === "system") {
        document.documentElement.removeAttribute("data-theme");
        localStorage.removeItem("theme");
      } else {
        document.documentElement.setAttribute("data-theme", next);
        localStorage.setItem("theme", next);
      }
    } catch {
      // Storage can be blocked; the theme still applies for this visit.
    }
    window.dispatchEvent(new Event("ui-theme"));
  };
  return (
    <DropdownMenu
      label="Theme"
      placement="top-end"
      trigger={
        <button type="button" className="ui-btn ui-btn-ghost ui-btn-icon ui-theme-toggle" aria-label="Theme" title="Theme">
          <Icon name="sun" className="ui-theme-sun" />
          <Icon name="moon" className="ui-theme-moon" />
        </button>
      }
      items={[
        { label: "Light", checked: choice === "light", onSelect: () => choose("light") },
        { label: "Dark", checked: choice === "dark", onSelect: () => choose("dark") },
        { label: "Match system", checked: choice === "system", onSelect: () => choose("system") },
      ]}
    />
  );
}

function isCurrent(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The list of screens, grouped. Used by the sidebar and the phone drawer. */
export function NavList({ items, pathname, onNavigate }: { items: ShellNavItem[]; pathname: string; onNavigate?: () => void }) {
  const groups: { name: string | null; items: ShellNavItem[] }[] = [];
  for (const item of items) {
    const name = item.group ?? null;
    let group = groups.find((entry) => entry.name === name);
    if (!group) {
      group = { name, items: [] };
      if (name === null) groups.unshift(group);
      else groups.push(group);
    }
    group.items.push(item);
  }
  return (
    <div className="ui-nav">
      {groups.map((group) => (
        <div key={group.name ?? ""} className="ui-nav-group" role={group.name ? "group" : undefined} aria-label={group.name ?? undefined}>
          {group.name && <div className="ui-nav-heading" aria-hidden="true">{group.name}</div>}
          <ul>
            {group.items.map((item) => {
              const current = isCurrent(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link href={item.href} className="ui-nav-link" aria-current={current ? "page" : undefined} onClick={onNavigate}>
                    <Icon name={item.icon ?? "dot"} />
                    <span>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function AccountChip({ account }: { account: ShellAccount }) {
  if (!account) return <span className="ui-muted">No account</span>;
  return (
    <div className="ui-account" title={`${account.email} · ${account.provider}`}>
      <Avatar name={account.email} size={28} />
      <div className="ui-account-text">
        <span className="ui-account-email">{account.email}</span>
        <Badge>{account.provider}</Badge>
      </div>
    </div>
  );
}

export type AppShellProps = { nav: ShellNavItem[]; account: ShellAccount; brand?: string; children: ReactNode };

/**
 * The frame around every screen: a sidebar on wide screens, a top bar with a
 * slide-in menu on phones. Also provides toasts and confirmations to the app.
 */
export function AppShell({ nav, account, brand = "Inbox app", children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);
  const mark = (
    <Link href="/" className="ui-brand">
      <span className="ui-brand-mark" aria-hidden="true">
        <Icon name="mail" size={16} />
      </span>
      {brand}
    </Link>
  );
  return (
    <ToastProvider>
      <ConfirmProvider>
        <a className="ui-skip" href="#main">
          Skip to content
        </a>
        <div className="ui-shell">
          <aside className="ui-sidebar">
            <div className="ui-sidebar-head">{mark}</div>
            <nav className="ui-sidebar-nav" aria-label="Main">
              <NavList items={nav} pathname={pathname} />
            </nav>
            <div className="ui-sidebar-foot">
              <AccountChip account={account} />
              <ThemeToggle />
            </div>
          </aside>
          <header className="ui-topbar">
            <IconButton icon="menu" label="Open menu" aria-haspopup="dialog" onClick={() => setMenuOpen(true)} />
            {mark}
            <ThemeToggle />
          </header>
          <main id="main" className="ui-main" tabIndex={-1}>
            <div className="ui-main-inner">{children}</div>
          </main>
        </div>
        <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} side="left" title={brand} className="ui-nav-drawer">
          <nav aria-label="Main">
            <NavList items={nav} pathname={pathname} onNavigate={() => setMenuOpen(false)} />
          </nav>
          <div className="ui-nav-drawer-foot">
            <AccountChip account={account} />
          </div>
        </Drawer>
      </ConfirmProvider>
    </ToastProvider>
  );
}
