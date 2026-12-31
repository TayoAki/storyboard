import { getDb, selectMailbox } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { currentSession, devAccessDenied, notSignedIn } from "@/lib/account";

const schema = z.object({ id: z.string().min(1).max(100) });

/** Switch this browser to another of the person's mailboxes. Other browsers keep their own choice. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const session = await currentSession();
  if (!session) return notSignedIn();
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a mailbox." }, { status: 400 });
  if (!(await selectMailbox(getDb(), { sessionId: session.id, userId: session.user.id, mailboxId: parsed.data.id }))) {
    return NextResponse.json({ error: "That mailbox was not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, selectedId: parsed.data.id });
}
