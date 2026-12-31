import { createRuleDraft, getDb, getRuleDraft } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { fail, overDailyLimit, readBody } from "../shared";

const schema = z.object({
  request: z.string().trim().min(3, "Describe the rule in a few words").max(4000),
  feedback: z.string().trim().min(1).max(1500).optional(),
  previousId: z.string().max(80).optional(),
});

/** Ask for a rule to be drafted from plain English. The worker writes the proposal; nothing is created. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (body.error) return body.error;
  const account = await requireAccount();
  const limited = await overDailyLimit(account.id);
  if (limited) return limited;

  const db = getDb();
  let { request: text } = body.data;
  if (body.data.previousId) {
    const previous = await getRuleDraft(db, account.id, body.data.previousId);
    if (!previous || previous.status !== "ready") return fail("The earlier draft is no longer available. Start again.", 409);
    if (!body.data.feedback) return fail("Say what to change.");
    // Try-again keeps the original request and adds up the feedback, so earlier corrections are not lost.
    text = previous.request;
    const feedback = [previous.feedback, body.data.feedback].filter(Boolean).join("\n").slice(-3000);
    return NextResponse.json({ id: await createRuleDraft(db, account.id, { request: text, feedback, previousId: previous.id }) });
  }
  return NextResponse.json({ id: await createRuleDraft(db, account.id, { request: text }) });
}
