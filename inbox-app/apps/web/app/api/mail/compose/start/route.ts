import { NextResponse } from "next/server";
import { z } from "zod";
import { idField, refuse } from "@/components/compose/server";
import { startCompose } from "@/components/compose/start";
import { currentMember, devAccessDenied } from "@/lib/account";

const schema = z.strictObject({ reply: idField.optional(), replyAll: idField.optional(), forward: idField.optional(), draft: idField.optional() }).refine((value) => Object.keys(value).length === 1);

/** What the editor starts with, for a reply, a forward or a draft written inside the open conversation. Changes nothing. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return refuse(400, "Say which email to answer, forward or continue.");
  const member = await currentMember();
  if (!member) return refuse(401, "Sign in first.");
  const answer = await startCompose(member, parsed.data, "/mail");
  if (answer.problem) return refuse(409, `${answer.problem.title}. ${answer.problem.message}`);
  const { initial, warning } = answer.start;
  return NextResponse.json({ initial, warning });
}
