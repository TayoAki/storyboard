import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { CommandPalette } from "@/components/CommandPalette";
import { FirstRunBanner } from "@/components/onboarding/FirstRunBanner";
import { Alert, AppShell, NAV_PREFS_COOKIE, parseNavPrefs, THEME_SCRIPT } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled, NAV, NAV_GROUPS, visibleNav } from "@/lib/nav";
import { navBadges } from "@/lib/nav-badges";
import "./globals.css";
import "@/components/ui/styles/index.css";

export const metadata: Metadata = {
  title: "Inbox app",
  description: "Email rules you can trust and undo",
  // A private tool: nothing here belongs in a search engine.
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#151714" },
  ],
};
export const dynamic = "force-dynamic";

/*
 * Shell slots (see components/ui/README.md, "Shell"):
 *   accountMenu   — bottom of the sidebar and of the phone menu. Omitted here, so the shell shows today's account chip.
 *   topbarActions — right side of the top bar. Empty today.
 * Pass a component to <AppShell accountMenu={...} topbarActions={...}> to fill one.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount().catch(() => null);
  const [badges, cookieStore] = await Promise.all([account ? navBadges(account.id).catch(() => ({})) : {}, cookies()]);
  const nav = visibleNav(NAV, { devPages: devPagesEnabled(), sandboxAccount: account?.provider === "sandbox" });
  return (
    // The theme script sets data-theme on <html> before React loads, hence suppressHydrationWarning.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <AppShell
          nav={nav}
          navGroups={NAV_GROUPS}
          navPrefs={parseNavPrefs(cookieStore.get(NAV_PREFS_COOKIE)?.value)}
          badges={badges}
          badgesUrl="/api/nav/badges"
          account={account ? { email: account.email, provider: account.provider } : null}
        >
          {!account && (
            <Alert tone="warn" title="No mail account yet" style={{ marginBottom: "var(--s-5)" }}>
              Run <code>pnpm migrate</code> and <code>pnpm seed</code>, then reload.
            </Alert>
          )}
          <FirstRunBanner />
          {children}
          <CommandPalette nav={nav} />
        </AppShell>
      </body>
    </html>
  );
}
