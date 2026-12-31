import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { CommandPalette } from "@/components/CommandPalette";
import { FirstRunBanner } from "@/components/onboarding/FirstRunBanner";
import { Alert, AppShell, THEME_SCRIPT } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { NAV } from "@/lib/nav";
import "./globals.css";
import "@/components/ui/styles/index.css";

export const metadata: Metadata = { title: "Inbox app", description: "Email rules you can trust and undo" };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#151714" },
  ],
};
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount().catch(() => null);
  return (
    // The theme script sets data-theme on <html> before React loads, hence suppressHydrationWarning.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <AppShell nav={NAV} account={account ? { email: account.email, provider: account.provider } : null}>
          {!account && (
            <Alert tone="warn" title="No mail account yet" style={{ marginBottom: "var(--s-5)" }}>
              Run <code>pnpm migrate</code> and <code>pnpm seed</code>, then reload.
            </Alert>
          )}
          <FirstRunBanner />
          {children}
          <CommandPalette nav={NAV} />
        </AppShell>
      </body>
    </html>
  );
}
