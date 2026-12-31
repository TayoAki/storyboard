import { getDb, resolveOutbound } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { respond } from "@/components/activity/respond";
import { devAccessDenied, requireAccount } from "@/lib/account";

// The user must state what they found in their Sent folder. There is no default,
// and "checked" must be true: an email is never sent again without that answer.
const schema = z.object({ checked: z.literal(true), resolution: z.enum(["was_sent", "not_sent_send_now"]) });

/** Settle an email that failed or may have been sent, after the user has checked. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Say whether the email was sent or not, after checking your Sent folder." }, { status: 400 });
  const account = await requireAccount();
  return respond(await resolveOutbound(getDb(), account.id, (await params).id, body.data.resolution));
}
