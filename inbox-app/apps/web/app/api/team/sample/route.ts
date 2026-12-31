import { fillSampleTeam, getDb } from "@app/db";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer } from "../shared";

/** Sandbox mailboxes only: add a made-up team with conversations, comments and approvals to look at. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, actor } = await requireMember();
  return answer(await fillSampleTeam(getDb(), account, actor));
}
