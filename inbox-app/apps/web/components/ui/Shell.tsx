"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";
import { ConfirmProvider } from "./Confirm";
import { Avatar } from "./Data";
import { Drawer } from "./Dialog";
import { Badge } from "./Feedback";
import { DropdownMenu } from "./Floating";
import { Icon } from "./Icon";
import { NavList } from "./Nav";
import { DEFAULT_NAV_PREFS, NAV_PREFS_COOKIE, serializeNavPrefs, type NavPrefs, type ShellBadges, type ShellNavItem } from "./nav-model";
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

type ShellState = { badges: ShellBadges; rail: boolean; refreshBadges: () => void; /** Where a screen's own links go, below the main ones. */ section: HTMLElement | null };
const ShellContext = createContext<ShellState>({ badges: {}, rail: false, refreshBadges: () => {}, section: null });

/** The sidebar counters, by key (see lib/nav-badges.ts). Kept current by the shell. */
export function useNavBadges(): ShellBadges {
  return useContext(ShellContext).badges;
}
/** For content placed in the shell's slots: `rail` is true when the sidebar is icon-only; `refreshBadges()` re-reads the counters now. */
export function useShell(): ShellState {
  return useContext(ShellContext);
}

/**
 * A screen's own links (the folders of the mailbox), shown in the sidebar below the main ones while that screen is open.
 * Nothing shows on phones or when the sidebar is icon-only: the screen needs another way to them there.
 */
export function SidebarSection({ children }: { children: ReactNode }) {
  const { section, rail } = useShell();
  return section && !rail ? createPortal(children, section) : null;
}

export type AppShellProps = {
  nav: ShellNavItem[];
  /** Group headings in display order (NAV_GROUPS from lib/nav.ts). */
  navGroups?: readonly string[];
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
  /** Slot: buttons at the right of the top bar (phones: beside the menu button; desktop: a slim bar above the page). */
  topbarActions?: ReactNode;
  children: ReactNode;
};

const REFRESH_MS = 30_000;

/**
 * The frame around every screen: a sidebar on wide screens (full or icon-only
 * rail), a top bar with a slide-in menu on phones. Also provides toasts,
 * confirmations and the nav counters to the app.
 */
export function AppShell({ nav, navGroups, account, brand = "Inbox app", badges: initialBadges = {}, badgesUrl, navPrefs = DEFAULT_NAV_PREFS, accountMenu, topbarActions, children }: AppShellProps) {
  const pathname = usePathname() ?? "/";
  const [menuOpen, setMenuOpen] = useState(false);
  const [section, setSection] = useState<HTMLElement | null>(null);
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
  const toggleMore = () => savePrefs({ ...prefs, more: !prefs.more });

  const state = useMemo(() => ({ badges, rail: prefs.rail, refreshBadges, section }), [badges, prefs.rail, refreshBadges, section]);
  const slot = accountMenu ?? <AccountChip account={account} />;
  const mark = (
    <Link href="/" className="ui-brand" aria-label={brand}>
      <span className="ui-brand-mark" aria-hidden="true">
        <Icon name="mail" size={16} />
      </span>
      <span className="ui-brand-name ui-rail-hide">{brand}</span>
    </Link>
  );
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
                {mark}
                <IconButton
                  className="ui-rail-toggle"
                  size="sm"
                  icon={prefs.rail ? "chevron-right" : "chevron-left"}
                  label={prefs.rail ? "Show screen names" : "Show icons only"}
                  aria-pressed={prefs.rail}
                  onClick={() => savePrefs({ ...prefs, rail: !prefs.rail })}
                />
              </div>
              <nav className="ui-sidebar-nav" aria-label="Main">
                <NavList items={nav} groupOrder={navGroups} pathname={pathname} badges={badges} collapsed={prefs.collapsed} onToggleGroup={toggleGroup} rail={prefs.rail} more={prefs.more} onToggleMore={toggleMore} />
                <div ref={setSection} className="ui-sidebar-section" />
              </nav>
              <div className="ui-sidebar-foot">
                <div className="ui-sidebar-account">{slot}</div>
                <ThemeToggle />
              </div>
            </aside>
            <header className="ui-topbar" data-actions={topbarActions ? true : undefined}>
              <IconButton className="ui-topbar-phone" icon="menu" label="Open menu" aria-haspopup="dialog" onClick={() => setMenuOpen(true)} />
              <span className="ui-topbar-phone ui-topbar-brand">{mark}</span>
              {topbarActions && <div className="ui-topbar-actions">{topbarActions}</div>}
              <span className="ui-topbar-phone">
                <ThemeToggle />
              </span>
            </header>
            <main id="main" className="ui-main" tabIndex={-1}>
              <div className="ui-main-inner">{children}</div>
            </main>
          </div>
          <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} side="left" title={brand} className="ui-nav-drawer">
            <nav aria-label="Main">
              <NavList items={nav} groupOrder={navGroups} pathname={pathname} badges={badges} collapsed={prefs.collapsed} onToggleGroup={toggleGroup} more={prefs.more} onToggleMore={toggleMore} onNavigate={() => setMenuOpen(false)} />
            </nav>
            <ShellContext.Provider value={{ ...state, rail: false }}>
              <div className="ui-nav-drawer-foot">{slot}</div>
            </ShellContext.Provider>
          </Drawer>
        </ShellContext.Provider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
