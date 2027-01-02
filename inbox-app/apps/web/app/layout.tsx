import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { cookies, headers } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { CompanionLauncher } from "@/components/companion/CompanionLauncher";
import { CommandPalette } from "@/components/CommandPalette";
import { JumpButton } from "@/components/JumpButton";
import { FirstRunBanner } from "@/components/onboarding/FirstRunBanner";
import { SiteFrame } from "@/components/site/SiteFrame";
import { Alert, AppShell, NAV_PREFS_COOKIE, parseNavPrefs, THEME_SCRIPT } from "@/components/ui";
import { VoiceControl } from "@/components/voice/VoiceControl";
import { getDb, getMailPreferences, listMailboxes, mailboxHas, setupSteps } from "@app/db";
import { ServiceNotices } from "@/components/admin/ServiceNotices";
import { ViewerBanner } from "@/components/team/ViewerBanner";
import { AccountSwitcher } from "@/components/accounts/AccountSwitcher";
import { SignedOutFrame } from "@/components/accounts/SignedOutFrame";
import { currentAccount, currentSession } from "@/lib/account";
import { MailSidebar } from "@/components/mail/MailSidebar";
import { devPagesEnabled, MAIN_GROUPS, NAV, NAV_GROUPS, visibleNav } from "@/lib/nav";
import { SETUP, setupCount } from "@/components/onboarding/setup";
import { SetupCard } from "@/components/onboarding/SetupCard";
import { firstName } from "@/lib/first-name";
import { navBadges } from "@/lib/nav-badges";
import { companionReady } from "@/lib/companion/ready";
import { SITE_FRAME_HEADER } from "@/lib/site/frame";
import { PhoneSetup } from "@/components/phone/PhoneSetup";
import { RecorderBar } from "@/components/recorder/RecorderBar";
import "./globals.css";
import "@/components/ui/styles/index.css";

export const metadata: Metadata = {
  title: "Inbox app",
  // On a phone's home screen. The rest is in app/manifest.ts.
  appleWebApp: { capable: true, title: "Inbox", statusBarStyle: "default" },
  icons: { icon: "/icons/app-192.png", apple: "/icons/app-180.png" },
  description: "Email rules you can trust and undo",
  // A private tool: nothing here belongs in a search engine.
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#151714" },
  ],
};
export const dynamic = "force-dynamic";

/*
 * Shell slots (see components/ui/README.md, "Shell"):
 *   accountMenu   — bottom of the sidebar and of the phone menu: the mailbox switcher, with sign-out.
 *   topbarActions — right side of the top bar: the command palette, and the assistant for people who may change things, once an AI key is set.
 * Pass a component to <AppShell accountMenu={...} topbarActions={...}> to fill one.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // The public site (app/(site)) has a frame of its own. proxy.ts sets this header; a visitor cannot.
  if ((await headers()).get(SITE_FRAME_HEADER) === "site") {
    return (
      <html lang="en" suppressHydrationWarning>
        <head>
          <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        </head>
        <body>
          <SiteFrame signedIn={(await currentSession().catch(() => null)) !== null}>{children}</SiteFrame>
        </body>
      </html>
    );
  }
  // Signed out, only the sign-in screen is reachable (proxy.ts sees to that): it gets a bare frame, not the app's navigation.
  const session = await currentSession().catch(() => null);
  const account = session ? await currentAccount().catch(() => null) : null;
  const mailboxes = session ? await listMailboxes(getDb(), session.user.id).catch(() => []) : [];
  const [badges, cookieStore] = await Promise.all([account ? navBadges(account.id).catch(() => ({})) : {}, cookies()]);
  const setUp = account && session?.mailbox?.role !== "viewer" ? await setupSteps(getDb(), account.id).then(setupCount).catch(() => SETUP.length) : SETUP.length;
  const mayAct = account !== null && session?.mailbox?.role !== "viewer";
  const talks = mayAct && (await getMailPreferences(getDb(), session!.user.id).then((own) => own.voiceOn).catch(() => false)) && (await mailboxHas(getDb(), account.id, "voice").catch(() => true));
  const nav = visibleNav(NAV, { devPages: devPagesEnabled(), sandboxAccount: account?.provider === "sandbox" });
  return (
    // The theme script sets data-theme on <html> before React loads, hence suppressHydrationWarning.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body data-mailbox-role={session?.mailbox?.role}>
        {!session ? <SignedOutFrame>{children}</SignedOutFrame> : (
        <AppShell
          nav={nav}
          bare={["/onboarding"]}
          navGroups={NAV_GROUPS}
          mainGroups={MAIN_GROUPS}
          mailSide={account ? <Suspense><MailSidebar canWrite={session.mailbox?.role !== "viewer"} /></Suspense> : undefined}
          assistantTop={setUp < SETUP.length ? <SetupCard done={setUp} total={SETUP.length} /> : undefined}
          navPrefs={parseNavPrefs(cookieStore.get(NAV_PREFS_COOKIE)?.value)}
          topbarActions={<><JumpButton />{talks && <VoiceControl nav={nav} assistant={companionReady()} />}{mayAct && <RecorderBar accountId={account.id} />}{mayAct && companionReady() && <CompanionLauncher accountId={account.id} name={firstName(session.user)} nav={nav} />}</>}
          badges={badges}
          badgesUrl={account ? "/api/nav/badges" : undefined}
          account={account ? { email: account.email, provider: account.provider } : null}
          accountMenu={<AccountSwitcher user={session.user} currentId={account?.id ?? null} mailboxes={mailboxes.map(({ id, email, label, provider }) => ({ id, email, label, provider }))} />}
        >
          {!account && (
            <Alert tone="info" title="No mailbox yet" style={{ marginBottom: "var(--s-5)" }}>
              Add one on the <Link href="/accounts">Mailboxes</Link> screen to get started.
            </Alert>
          )}
          <ServiceNotices mailboxId={account?.id} />
          <ViewerBanner role={session.mailbox?.role} />
          {session.mailbox?.role !== "viewer" && <FirstRunBanner />}
          {children}
          <CommandPalette nav={nav} />
          <PhoneSetup />
        </AppShell>
        )}
      </body>
    </html>
  );
}
