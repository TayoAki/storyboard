import { getDb, startRecording } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireMember } from "@/lib/account";
import { answer, readBody } from "../shared";

// `told` is the person saying that everyone in the meeting knows. Without it nothing starts.
const schema = z.object({ ref: z.string().max(200).optional(), title: z.string().max(500).optional(), source: z.enum(["call", "room", "file"]), told: z.literal(true) });

/** Begin a recording, for a meeting or for a talk that is in no calendar. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  const { user, account } = await requireMember();
  const { ref, title, source } = body.data;
  return answer(await startRecording(getDb(), account.id, ref ? { ref } : { title: title ?? "" }, source, user.id));
}
