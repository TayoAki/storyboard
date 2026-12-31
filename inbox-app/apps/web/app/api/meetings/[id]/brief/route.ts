import { deleteBriefs, getDb, getMeeting, latestBrief, requestBrief } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount, requireMember } from "@/lib/account";
import { answer, idOf, refuse, type RouteId } from "../../shared";

/** Ask the worker to prepare this meeting from the mail with the people in it. */
export async function POST(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { user, account } = await requireMember();
  return answer(await requestBrief(getDb(), account.id, await idOf(route), user.id));
}

/** How far it is. The page reads the result itself. */
export async function GET(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id: accountId } = await requireAccount();
  const meeting = await getMeeting(getDb(), accountId, await idOf(route));
  const brief = meeting?.id ? await latestBrief(getDb(), accountId, meeting.id) : null;
  return brief ? NextResponse.json({ id: brief.id, status: brief.status }) : refuse(404, "There is no preparation yet.");
}

/** Delete what was prepared. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteBriefs(getDb(), (await requireAccount()).id, await idOf(route)));
}
