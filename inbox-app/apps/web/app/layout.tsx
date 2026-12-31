import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { currentAccount } from "@/lib/account";
import "./globals.css";

export const metadata: Metadata = { title: "Inbox app", description: "Email rules you can trust and undo" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount().catch(() => null);
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <header className="top">
            <span className="brand">Inbox app</span>
            <nav className="nav">
              <Link href="/">Activity</Link>
              <Link href="/review">Review queue</Link>
              <Link href="/rules">Rules</Link>
              <Link href="/sandbox">Sandbox inbox</Link>
            </nav>
            <span className="account">{account ? `${account.email} · ${account.provider}` : "no account"}</span>
          </header>
          {!account && <div className="notice">No mail account yet. Run <code>pnpm migrate</code> and <code>pnpm seed</code>, then reload.</div>}
          {children}
        </div>
      </body>
    </html>
  );
}
