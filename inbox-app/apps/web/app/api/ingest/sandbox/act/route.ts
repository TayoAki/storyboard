import { actInSandboxMailbox, getDb } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z
  .object({
    messageId: z.string().min(1).max(300),
    wholeThread: z.boolean().default(false),
    op: z.enum(["add_label", "remove_label", "archive", "unarchive", "mark_spam", "unmark_spam"]),
    label: z.string().trim().min(1).max(60).optional(),
  })
  .refine((input) => !input.op.endsWith("_label") || input.label, "Enter a label.");

/**
 * Development only: do something in the sandbox mailbox as the user would in
 * their own mail program. It goes past the app on purpose and leaves no
 * record in it, so that noticing such changes can be tried and tested.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message === "Enter a label." ? "Enter a label." : "Say what to do with which email." }, { status: 400 });
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "Account is not a sandbox account" }, { status: 400 });
  const changed = await actInSandboxMailbox(getDb(), account.id, parsed.data);
  return changed === null ? NextResponse.json({ error: "That email was not found." }, { status: 404 }) : NextResponse.json({ ok: true, changed });
}
