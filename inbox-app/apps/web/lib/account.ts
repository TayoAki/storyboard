import { getDb, type MailAccount } from "@app/db";
import { NextResponse } from "next/server";

/**
 * Sign-in is not built yet (see docs/BUILD_PLAN.md, Phase 0). Until it is, the
 * app runs as the single seeded account and refuses to serve in production
 * unless explicitly allowed, so it cannot be exposed by accident.
 */
export function devAccessDenied(): NextResponse | null {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_NO_AUTH !== "1") {
    return NextResponse.json({ error: "Sign-in is not implemented yet. Refusing to serve without authentication." }, { status: 501 });
  }
  return null;
}

export async function currentAccount(): Promise<MailAccount | null> {
  return (await getDb().query<MailAccount>("select * from mail_accounts order by created_at limit 1"))[0] ?? null;
}

export async function requireAccount(): Promise<MailAccount> {
  const account = await currentAccount();
  if (!account) throw new Error("No mail account. Run `pnpm seed` first.");
  return account;
}
