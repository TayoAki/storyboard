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
  cc: z.array(z.string().email()).max(20).optional(),
  /** Deliver onto an existing sandbox conversation instead of starting a new one. */
  threadId: z.string().min(1).max(200).optional(),
  /** Raw header values, as a real provider would deliver them. Empty values are ignored. */
  headers: z
    .object({
      listUnsubscribe: z.string().max(2000).optional(),
      listUnsubscribePost: z.string().max(200).optional(),
      listId: z.string().max(300).optional(),
      precedence: z.string().max(40).optional(),
      autoSubmitted: z.string().max(40).optional(),
    })
    .optional(),
});

const HEADER_NAME = { listUnsubscribe: "List-Unsubscribe", listUnsubscribePost: "List-Unsubscribe-Post", listId: "List-Id", precedence: "Precedence", autoSubmitted: "Auto-Submitted" } as const;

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
  const headers: Record<string, string> = {};
  for (const [key, name] of Object.entries(HEADER_NAME)) {
    const value = email.headers?.[key as keyof typeof HEADER_NAME]?.trim();
    if (value) headers[name] = value;
  }
  await createSandboxStore(db, account.id).insert({
    id, threadId: email.threadId ?? `t_${id}`, kind: "inbound", fromName: email.fromName ?? null, fromEmail: email.from.toLowerCase(),
    toEmail: account.email, subject: email.subject, body: email.body, labels: [], archived: false, isRead: false,
    starred: false, authPass: email.authPass, createdAt: new Date(), cc: (email.cc ?? []).map((address) => address.toLowerCase()), headers,
  });
  await ingestMessageEvent(db, { accountId: account.id, provider: "sandbox", eventId: `evt_${id}`, messageId: id, payload: { messageId: id } });
  return NextResponse.json({ ok: true, messageId: id });
}
