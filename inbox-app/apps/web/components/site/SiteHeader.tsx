"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Icon, ThemeToggle } from "@/components/ui";
import { Portal } from "@/components/ui/layers";
import { HEADER_LINKS, type SiteLink } from "@/lib/site/nav";

/**
 * The bar at the top of every public page. Links into the app are plain links
 * (a full page load), because the app has a different frame around it.
 */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname() ?? "/";
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (menu.current) menu.current.open = false;
  };
  useEffect(close, [pathname]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menu.current?.open) return;
      close();
      menu.current.querySelector("summary")?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  const current = (link: SiteLink) => (pathname === link.href ? "page" : pathname.startsWith(`${link.href}/`) ? "true" : undefined);
  const links = HEADER_LINKS.map((link) => (
    <Link key={link.href} href={link.href} aria-current={current(link)}>
      {link.label}
    </Link>
  ));
  const door = signedIn ? { href: "/", label: "Open the app" } : { href: "/login", label: "Sign in" };

  return (
    <header className="site-head">
      <div className="site-wrap site-head-in">
        <Link href={signedIn ? "/home" : "/"} className="ui-brand site-plain" aria-label="Inbox app, home page">
          <span className="ui-brand-mark" aria-hidden="true">
            <Icon name="mail" size={16} />
          </span>
          <span className="ui-brand-name">Inbox app</span>
        </Link>
        <nav className="site-nav" aria-label="Site">
          {links}
        </nav>
        <div className="site-head-end">
          {/* The kit places a menu only once some portal has been mounted. The app's shell always has one; here nothing else does. */}
          <Portal>{null}</Portal>
          <ThemeToggle />
          <span className="site-signin">
            <DoorLink {...door} />
          </span>
          <details className="site-menu" ref={menu}>
            <summary>
              <Icon name="menu" size={18} />
              Menu
            </summary>
            <nav className="site-menu-panel" aria-label="Site menu">
              {links}
              <a href={door.href}>{door.label}</a>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

/** A full page load into the app, looking like the kit's button. */
function DoorLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="ui-btn ui-btn-secondary site-plain">
      {label}
    </a>
  );
}
