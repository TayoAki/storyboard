import { getDb, PLAYGROUND_DAILY_LIMIT, playgroundRunsToday, requestPlaygroundRun } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, readBody } from "../shared";

const schema = z.object({
  fromName: z.string().trim().max(80, "Keep the sender's name under 80 characters").nullish().transform((value) => value || null),
  fromEmail: z.string().trim().toLowerCase().email("Enter the sender's address, for example dana@example.com").max(254).default("someone@example.com"),
  subject: z.string().trim().max(300, "Keep the subject under 300 characters").default(""),
  body: z.string().trim().min(1, "Paste or type the email to answer").max(8000, "Keep the email under 8,000 characters"),
  guidance: z.string().trim().max(1000, "Keep the guidance under 1,000 characters").nullish(),
});

/**
 * Ask for a trial draft of a pasted email, with and without the profile. The
 * worker writes both; nothing is saved to the mailbox and nothing is sent.
 */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const db = getDb();
  const account = await requireAccount();
  if ((await playgroundRunsToday(db, account.id)) >= PLAYGROUND_DAILY_LIMIT) return fail(`You have reached today's limit of ${PLAYGROUND_DAILY_LIMIT} trial drafts. Try again tomorrow.`, 429);
  const { guidance, ...email } = body.data;
  return NextResponse.json({ id: await requestPlaygroundRun(db, { accountId: account.id, email, guidance }) });
}
