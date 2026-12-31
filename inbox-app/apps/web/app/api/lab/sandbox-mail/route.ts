import { randomUUID } from "node:crypto";
import { createSandboxStore, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { OLDER_MAIL } from "@/components/lab/samples";
import { devAccessDenied, requireAccount } from "@/lib/account";

/**
 * Sandbox only: put example emails in the mailbox without processing them,
 * like mail that arrived before the app was connected. Gives the Test lab
 * something to dry-run and backfill.
 */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "Example mail can only be added to a sandbox mailbox" }, { status: 400 });

  const store = createSandboxStore(getDb(), account.id);
  const now = Date.now();
  for (const [index, email] of OLDER_MAIL.entries()) {
    const id = `sbx_${randomUUID()}`;
    await store.insert({
      id, threadId: `t_${id}`, kind: "inbound", fromName: email.fromName ?? null, fromEmail: email.from, toEmail: account.email,
      subject: email.subject, body: email.body, labels: [], archived: false, isRead: false, starred: false, authPass: email.authPass,
      // Spread over the last few days, oldest first.
      createdAt: new Date(now - (OLDER_MAIL.length - index) * 5 * 60 * 60 * 1000),
    });
  }
  return NextResponse.json({ ok: true, added: OLDER_MAIL.length });
}
