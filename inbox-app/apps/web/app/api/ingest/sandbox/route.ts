import { randomUUID } from "node:crypto";
import { createSandboxStore, getDb, ingestMessageEvent } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({
  from: z.string().email(),
  fromName: z.string().max(100).optional(),
  subject: z.string().min(1).max(300),
  body: z.string().max(20000),
  authPass: z.boolean().default(true),
});

/** Development only: deliver an email to the sandbox mailbox and push the event, as a provider would. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid email", issues: parsed.error.issues }, { status: 400 });

  const db = getDb();
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "Account is not a sandbox account" }, { status: 400 });

  const id = `sbx_${randomUUID()}`;
  const email = parsed.data;
  await createSandboxStore(db, account.id).insert({
    id, threadId: `t_${id}`, kind: "inbound", fromName: email.fromName ?? null, fromEmail: email.from.toLowerCase(),
    toEmail: account.email, subject: email.subject, body: email.body, labels: [], archived: false, isRead: false,
    starred: false, authPass: email.authPass, createdAt: new Date(),
  });
  await ingestMessageEvent(db, { accountId: account.id, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: { messageId: id } });
  return NextResponse.json({ ok: true, messageId: id });
}
