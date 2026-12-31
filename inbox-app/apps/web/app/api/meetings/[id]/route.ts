import { deleteMeeting, getDb, updateOwnMeeting } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, ownMeetingSchema, readBody, type RouteId } from "../shared";

/** Change a meeting that was added by hand. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, ownMeetingSchema);
  if (!body.ok) return body.response;
  return answer(await updateOwnMeeting(getDb(), (await requireAccount()).id, await idOf(route), body.data));
}

/** Delete a meeting added by hand, or what is left of one whose event is gone. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteMeeting(getDb(), (await requireAccount()).id, await idOf(route)));
}
