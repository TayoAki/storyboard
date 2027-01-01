import { getDb, saveRecordSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.object({ calls: z.enum(["all", "outside", "organised", "chosen"]).nullable(), notes: z.boolean(), email: z.boolean(), draft: z.boolean() });

/** Which calls to offer to record, and what happens with the notes. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await saveRecordSettings(getDb(), (await requireAccount()).id, body.data));
}
