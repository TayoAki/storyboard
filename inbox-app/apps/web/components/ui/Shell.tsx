"use client";

import { OPEN_PALETTE } from "@/components/page-commands";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { ConfirmProvider } from "./Confirm";
import { useHotkeys } from "./hooks";
import { Avatar } from "./Data";
import { Drawer } from "./Dialog";
import { Badge } from "./Feedback";
import { DropdownMenu } from "./Floating";
import { Icon } from "./Icon";
import { NavList } from "./Nav";
import { DEFAULT_NAV_PREFS, NAV_PREFS_COOKIE, serializeNavPrefs, sideOf, type NavPrefs, type ShellBadges, type ShellNavItem } from "./nav-model";
import { PhoneTabs } from "./PhoneTabs";
import { ToastProvider } from "./Toast";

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

/** Today's account: avatar, address and provider. The default content of the shell's account slot. In the rail only the avatar shows. */
export function AccountChip({ account }: { account: ShellAccount }) {
  if (!account) return <span className="ui-muted ui-rail-hide">No account</span>;
  return (
    <div className="ui-account" title={`${account.email} · ${account.provider}`}>
      <Avatar name={account.email} size={28} />
      <div className="ui-account-text ui-rail-hide">
        <span className="ui-account-email">{account.email}</span>
        <Badge>{account.provider}</Badge>
      </div>
    </div>
  );
}

type ShellState = { badges: ShellBadges; rail: boolean; refreshBadges: () => void; /** Closes the slide-in menu of a phone, after a link in it that stays on the same page. */ closeMenu: () => void };
const ShellContext = createContext<ShellState>({ badges: {}, rail: false, refreshBadges: () => {}, closeMenu: () => {} });

/** The sidebar counters, by key (see lib/nav-badges.ts). Kept current by the shell. */
export function useNavBadges(): ShellBadges {
  return useContext(ShellContext).badges;
}
/** For content placed in the shell's slots: `rail` is true when the sidebar is icon-only; `refreshBadges()` re-reads the counters now. */
export function useShell(): ShellState {
  return useContext(ShellContext);
}

/** The two sides of the app, as one switch at the top of the sidebar. In the rail: two icons. */
function SideSwitch({ side }: { side: "mail" | "assistant" }) {
  return (
    <nav className="ui-sides" aria-label="Part of the app">
      <Link href="/mail" aria-current={side === "mail" ? "true" : undefined} title="Mail (g then i)"><Icon name="inbox" size={16} /><span>Mail</span></Link>
      <Link href="/assistant" aria-current={side === "assistant" ? "true" : undefined} title="Assistant (g then a)"><Icon name="zap" size={16} /><span>Assistant</span></Link>
    </nav>
  );
}

export type AppShellProps = {
  nav: ShellNavItem[];
  /** Group headings in display order (NAV_GROUPS from lib/nav.ts). */
  navGroups?: readonly string[];
  /** Headings that are always shown; the screens under the others are behind "Tools". */
  mainGroups?: readonly string[];
  /** Slot: what the sidebar holds on the mailbox's side of the app (/mail and below). With it, the sidebar has a switch between the two sides. */
  mailSide?: ReactNode;
  /** Slot: above the list on the other side, for example how far setup is. */
  assistantTop?: ReactNode;
  account: ShellAccount;
  brand?: string;
  /** Counters for nav items with a `badge` key, as computed on the server for this request. */
  badges?: ShellBadges;
  /** A GET route returning `{ badges }`. When set, the shell re-reads the counters on navigation, on returning to the tab and every 30 seconds. */
  badgesUrl?: string;
  /** The folded groups and rail choice read from the "ui-nav" cookie, so the first paint is already right. */
  navPrefs?: NavPrefs;
  /** Slot: bottom of the sidebar and of the phone menu. Default: the account chip. For an account switcher and sign-out. */
  accountMenu?: ReactNode;
  /** Addresses that fill the window by themselves, without the sidebar and the bars (the guided setup). */
  bare?: readonly string[];
  /** Slot: buttons at the right of the top bar (phones: beside the menu button; desktop: a slim bar above the page). */
  topbarActions?: ReactNode;
  children: ReactNode;
};

const REFRESH_MS = 30_000;

/** "g" and then a letter goes to a part of the app, from any screen. */
const GO: Record<string, string> = { i: "/mail", a: "/assistant", r: "/rules", u: "/senders", h: "/", s: "/settings" };
function useGoKeys(go: (href: string) => void) {
  const since = useRef(0);
  useHotkeys({ g: () => { since.current = Date.now(); } });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "g" || Date.now() - since.current > 1500) return;
      since.current = 0;
      const href = !event.metaKey && !event.ctrlKey && !event.altKey && GO[event.key.toLowerCase()];
      if (!href) return;
      // Before the screen's own keys: "a" alone means something else there.
      event.preventDefault();
      event.stopPropagation();
      go(href);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [go]);
}

/**
 * The frame around every screen: a sidebar on wide screens (full or icon-only
 * rail), a top bar with a slide-in menu on phones. Also provides toasts,
 * confirmations and the nav counters to the app.
 */
export function AppShell({ nav, navGroups, mainGroups, mailSide, assistantTop, account, brand = "Inbox app", badges: initialBadges = {}, badgesUrl, navPrefs = DEFAULT_NAV_PREFS, accountMenu, topbarActions, bare, children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const [menuOpen, setMenuOpen] = useState(false);
  const router = useRouter();
  const side = mailSide ? sideOf(pathname) : "assistant";
  const [prefs, setPrefs] = useState<NavPrefs>(navPrefs);
  const [badges, setBadges] = useState<ShellBadges>(initialBadges);
  useEffect(() => setMenuOpen(false), [pathname]);

  // The server sends fresh counters with every render of the layout (after router.refresh()).
  const sent = JSON.stringify(initialBadges);
  useEffect(() => setBadges(JSON.parse(sent) as ShellBadges), [sent]);

  const fetching = useRef(false);
  const refreshBadges = useCallback(() => {
    if (!badgesUrl || fetching.current || document.visibilityState === "hidden") return;
    fetching.current = true;
    fetch(badgesUrl, { headers: { accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { badges?: ShellBadges } | null) => data?.badges && setBadges(data.badges))
      .catch(() => {}) // counters are a nicety: keep the last known numbers
      .finally(() => (fetching.current = false));
  }, [badgesUrl]);
  useEffect(() => {
    if (!badgesUrl) return;
    const timer = setInterval(refreshBadges, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshBadges);
    window.addEventListener("focus", refreshBadges);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshBadges);
      window.removeEventListener("focus", refreshBadges);
    };
  }, [badgesUrl, refreshBadges]);
  // Moving between screens does not re-render the layout, so ask again.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else refreshBadges();
  }, [pathname, refreshBadges]);

  const savePrefs = (next: NavPrefs) => {
    setPrefs(next);
    try {
      document.cookie = `${NAV_PREFS_COOKIE}=${serializeNavPrefs(next)}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      // Cookies can be blocked; the choice still holds until the page reloads.
    }
  };
  const toggleGroup = (name: string) => savePrefs({ ...prefs, collapsed: prefs.collapsed.includes(name) ? prefs.collapsed.filter((entry) => entry !== name) : [...prefs.collapsed, name] });
  const toggleRail = () => savePrefs({ ...prefs, rail: !prefs.rail });
  useHotkeys({ "mod+b": toggleRail });
  const toggleMore = () => savePrefs({ ...prefs, more: !prefs.more });

  const state = useMemo(() => ({ badges, rail: prefs.rail, refreshBadges, closeMenu: () => setMenuOpen(false) }), [badges, prefs.rail, refreshBadges]);
  useGoKeys(router.push);
  const pinned = nav.filter((item) => item.pinned);
  const listed = nav.filter((item) => !item.pinned);
  const links = (rail: boolean, onNavigate?: () => void) => (
    <>
      {!rail && assistantTop}
      <NavList items={listed} groupOrder={navGroups} mainGroups={mainGroups} pathname={pathname} badges={badges} collapsed={prefs.collapsed} onToggleGroup={toggleGroup} rail={rail} more={prefs.more} onToggleMore={toggleMore} onNavigate={onNavigate} onFind={() => { onNavigate?.(); setTimeout(() => window.dispatchEvent(new Event(OPEN_PALETTE)), 0); }} />
      {pinned.length > 0 && <div className="ui-nav-pinned"><NavList items={pinned} pathname={pathname} badges={badges} rail={rail} onNavigate={onNavigate} /></div>}
    </>
  );
  const slot = accountMenu ?? <AccountChip account={account} />;
  const mark = (
    <Link href="/" className="ui-brand" aria-label={brand}>
      <span className="ui-brand-mark" aria-hidden="true">
        <Icon name="mail" size={16} />
      </span>
      <span className="ui-brand-name ui-rail-hide">{brand}</span>
    </Link>
  );
  if (bare?.includes(pathname)) {
    return (
      <ToastProvider>
        <ConfirmProvider>
          <ShellContext.Provider value={state}><main id="main" tabIndex={-1}>{children}</main></ShellContext.Provider>
        </ConfirmProvider>
      </ToastProvider>
    );
  }
  return (
    <ToastProvider>
      <ConfirmProvider>
        <ShellContext.Provider value={state}>
          <a className="ui-skip" href="#main">
            Skip to content
          </a>
          <div className="ui-shell" data-rail={prefs.rail || undefined}>
            <aside className="ui-sidebar">
              <div className="ui-sidebar-head">
                {mailSide ? <SideSwitch side={side} /> : mark}
                <IconButton
                  className="ui-rail-toggle"
                  size="sm"
                  icon="sidebar"
                  label={prefs.rail ? "Expand the sidebar (Ctrl+B)" : "Collapse the sidebar (Ctrl+B)"}
                  onClick={toggleRail}
                />
              </div>
              <nav className="ui-sidebar-nav" aria-label={side === "mail" ? "Mailbox" : "Main"}>
                {side === "mail" ? mailSide : links(prefs.rail)}
              </nav>
              <div className="ui-sidebar-foot">
                <div className="ui-sidebar-account">{slot}</div>
                <ThemeToggle />
              </div>
            </aside>
            <header className="ui-topbar" data-actions={topbarActions ? true : undefined}>
              <span className="ui-topbar-phone ui-topbar-brand">{mark}</span>
              {topbarActions && <div className="ui-topbar-actions">{topbarActions}</div>}
              <span className="ui-topbar-phone">
                <ThemeToggle />
              </span>
            </header>
            <main id="main" className="ui-main" tabIndex={-1}>
              <div className="ui-main-inner">{children}</div>
            </main>
            <PhoneTabs pathname={pathname} badges={badges} menuOpen={menuOpen} onMenu={() => setMenuOpen(true)} />
          </div>
          <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} side="left" title={brand} className="ui-nav-drawer">
            <ShellContext.Provider value={{ ...state, rail: false }}>
              {mailSide && <SideSwitch side={side} />}
              <nav aria-label={side === "mail" ? "Mailbox" : "Main"}>{side === "mail" ? mailSide : links(false, () => setMenuOpen(false))}</nav>
              <div className="ui-nav-drawer-foot">{slot}</div>
            </ShellContext.Provider>
          </Drawer>
        </ShellContext.Provider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
