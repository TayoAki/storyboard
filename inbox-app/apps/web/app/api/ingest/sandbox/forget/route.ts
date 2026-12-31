import { forgetSandboxHistory, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";

/** Development only: throw away the sandbox mailbox's history of changes, as a real mailbox does after a while. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "Account is not a sandbox account" }, { status: 400 });
  await forgetSandboxHistory(getDb(), account.id);
  return NextResponse.json({ ok: true });
}
