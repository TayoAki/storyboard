"use client";

import { forgetThisBrowser } from "@/components/phone/browser";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { mailService } from "@app/core";
import { NAV } from "@/lib/nav";
import { apiRequest, Avatar, DropdownMenu, type MenuItem } from "@/components/ui";

export type SwitcherMailbox = { id: string; email: string; label: string | null; provider: string };

export const providerName = (provider: string) => mailService(provider)?.name ?? (provider === "sandbox" ? "Test mailbox" : provider);

/**
 * Where to land after switching: the listed screen this page belongs to. A
 * detail page of the old mailbox does not exist in the new one, and the
 * sandbox screen exists only for test mailboxes.
 */
export function screenAfterSwitch(pathname: string, provider: string | undefined): string {
  const screens = NAV.filter((item) => item.href !== "/" && (pathname === item.href || pathname.startsWith(`${item.href}/`)));
  const screen = screens.sort((a, b) => b.href.length - a.href.length)[0];
  return !screen || (screen.only === "sandbox" && provider !== "sandbox") ? "/" : screen.href;
}

/**
 * The shell's account slot: shows the mailbox in use and opens a menu to
 * switch mailbox, manage mailboxes and devices, and sign out. The shell mounts
 * it twice (sidebar and phone menu); each copy keeps its own menu state.
 */
export function AccountSwitcher({ user, mailboxes, currentId }: { user: { email: string; name: string | null }; mailboxes: SwitcherMailbox[]; currentId: string | null }) {
  const pathname = usePathname() ?? "/";
  const [busy, setBusy] = useState(false);
  const current = mailboxes.find((mailbox) => mailbox.id === currentId) ?? null;

  async function choose(id: string) {
    if (id === currentId || busy) return;
    setBusy(true);
    const result = await apiRequest("/api/accounts/select", { body: { id } });
    // A full load, so nothing of the old mailbox stays on the page.
    if (result.ok) window.location.assign(screenAfterSwitch(pathname, mailboxes.find((mailbox) => mailbox.id === id)?.provider));
    else setBusy(false);
  }
  async function signOut() {
    setBusy(true);
    await forgetThisBrowser();
    await apiRequest("/api/auth/signout");
    window.location.assign("/login");
  }

  const items: MenuItem[] = [
    { type: "label", label: mailboxes.length ? "Mailboxes" : "No mailbox yet" },
    ...mailboxes.map((mailbox): MenuItem => ({
      label: mailbox.label ? `${mailbox.label} (${mailbox.email})` : mailbox.email,
      checked: mailbox.id === currentId,
      onSelect: () => void choose(mailbox.id),
    })),
    { type: "separator" },
    { label: "Manage mailboxes", icon: "inbox", href: "/accounts" },
    { label: "Company and plan", icon: "users", href: "/company" },
    { label: "On your phone", icon: "phone", href: "/phone" },
    { label: "Signed-in devices", icon: "shield", href: "/accounts/sessions" },
    { type: "separator" },
    { type: "label", label: `Signed in as ${user.email}` },
    { label: "Sign out", icon: "arrow-right", onSelect: () => void signOut() },
  ];
  const title = current ? current.label ?? current.email : "No mailbox";

  return (
    <DropdownMenu
      label="Mailbox and account"
      placement="top-start"
      items={items}
      trigger={
        <button
          type="button"
          className="ui-account"
          aria-label={`Mailbox: ${title}. Open the mailbox and account menu`}
          aria-busy={busy || undefined}
          title={current ? `${current.email} · ${providerName(current.provider)}` : user.email}
          style={{ width: "100%", padding: "var(--s-1)", border: 0, borderRadius: "var(--radius-sm)", background: "none", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" }}
        >
          <Avatar name={current?.email ?? user.email} size={28} />
          <span className="ui-account-text ui-rail-hide">
            <span className="ui-account-email">{title}</span>
            <span className="ui-muted">{current ? providerName(current.provider) : "Add a mailbox"}</span>
          </span>
        </button>
      }
    />
  );
}
