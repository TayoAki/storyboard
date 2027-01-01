import { addSandboxMailbox, currentCompany, getDb, listMailboxes, recordAudit, selectMailbox } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";
import { sandboxMailboxesEnabled } from "@/lib/auth/policy";

export const dynamic = "force-dynamic";

/** The signed-in person's mailboxes and which one this browser is looking at. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  return NextResponse.json({ mailboxes: await listMailboxes(getDb(), session.user.id), selectedId: session.mailbox?.id ?? null }, { headers: { "cache-control": "no-store" } });
}

const schema = z.object({ email: z.string().trim().email().max(254), companyId: z.string().max(100).nullish() });

/** Add a built-in test mailbox and switch this browser to it. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  if (!sandboxMailboxesEnabled()) return NextResponse.json({ error: "Test mailboxes are turned off here." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address for the test mailbox." }, { status: 400 });
  const db = getDb();
  const added = await addSandboxMailbox(db, { userId: session.user.id, email: parsed.data.email, companyId: parsed.data.companyId ?? (await currentCompany(db, session))?.id });
  if (!added.ok) return NextResponse.json({ error: added.error }, { status: 409 });
  await selectMailbox(db, { sessionId: session.id, userId: session.user.id, mailboxId: added.mailbox.id });
  await recordAudit(db, { userId: session.user.id, kind: "mailbox_added", detail: { mailboxId: added.mailbox.id, provider: "sandbox" } });
  return NextResponse.json({ ok: true, mailbox: added.mailbox });
}
