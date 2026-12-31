import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { navBadges } from "@/lib/nav-badges";

export const dynamic = "force-dynamic";

/** The sidebar counters for the current account. The shell re-reads this between page loads. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return NextResponse.json({ badges: await navBadges(account.id) }, { headers: { "cache-control": "no-store" } });
}
