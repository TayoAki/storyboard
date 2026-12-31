import { getDb, getMeeting, listMeetingFollowUps, requestMeetingFollowUp } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, refuse, type RouteId } from "../../shared";

const address = z.array(z.string().max(300)).max(100);
const schema = z.object({ to: address, cc: address, subject: z.string().max(1000), body: z.string().max(200_000) });

/** Save the follow-up as an unsent draft, to the people the person chose. Nothing is sent. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await requestMeetingFollowUp(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}

/** The follow-ups made for this meeting and where their drafts are. */
export async function GET(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { id: accountId } = await requireAccount();
  const meeting = await getMeeting(getDb(), accountId, await idOf(route));
  if (!meeting) return refuse(404, "That meeting was not found.");
  return NextResponse.json({ followUps: meeting.id ? await listMeetingFollowUps(getDb(), accountId, meeting.id) : [] });
}
