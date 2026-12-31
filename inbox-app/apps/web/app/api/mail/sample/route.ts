import { fillSandboxWithSamples, getDb, SAMPLE_THREADS_DEFAULT } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";

const schema = z.object({ threads: z.number().int().min(10).max(3000).default(SAMPLE_THREADS_DEFAULT) });

/**
 * Sandbox accounts only: add sample conversations straight to the sandbox
 * mailbox so the mail screen can be tried. No event is pushed, so rules do
 * not run on them. A real mailbox is never written to.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse((await request.json().catch(() => null)) ?? {});
  if (!body.success) return NextResponse.json({ error: "Choose between 10 and 3,000 conversations." }, { status: 400 });
  const account = await requireAccount();
  if (account.provider !== "sandbox") return NextResponse.json({ error: "Sample mail can only be added to a sandbox mailbox." }, { status: 403 });
  const result = await fillSandboxWithSamples(getDb(), account, { threads: body.data.threads });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 403 });
  return NextResponse.json(result);
}
