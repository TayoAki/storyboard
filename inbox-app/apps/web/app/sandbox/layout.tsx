import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { currentAccount } from "@/lib/account";

/** The sandbox only exists for sandbox accounts: for a real mailbox the address answers "not found" and the nav entry is hidden (lib/nav.ts). */
export default async function SandboxLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount().catch(() => null);
  if (account && account.provider !== "sandbox") notFound();
  return children;
}
