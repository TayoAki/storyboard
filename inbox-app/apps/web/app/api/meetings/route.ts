import { createOwnMeeting, getDb } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, ownMeetingSchema, readBody } from "./shared";

/** Add a meeting by hand. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, ownMeetingSchema);
  if (!body.ok) return body.response;
  return answer(await createOwnMeeting(getDb(), (await requireAccount()).id, body.data));
}
