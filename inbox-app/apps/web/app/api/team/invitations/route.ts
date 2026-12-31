import { createInvitation, getDb, INVITE_DAYS } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.object({
  role: z.enum(["admin", "member", "viewer"]),
  email: z.union([z.string().trim().email().max(254), z.literal("")]).nullish(),
  note: z.string().max(300).nullish(),
  days: z.number().int().min(INVITE_DAYS.min).max(INVITE_DAYS.max).optional(),
});

/** Make an invitation. The answer is the only time the link's secret is sent. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema, `Choose a role, a valid address (or none) and ${INVITE_DAYS.min} to ${INVITE_DAYS.max} days.`);
  if (body.refused) return body.refused;
  const { actor } = await requireMember();
  return answer(await createInvitation(getDb(), actor, body.data));
}
