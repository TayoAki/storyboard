import { getDb, setDayHours } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, rangesSchema, readBody } from "../shared";

const schema = z.object({ days: z.array(z.string().max(10)).min(1).max(60), hours: rangesSchema, note: z.string().max(500) });

/** Set a day off, or other hours, for up to 60 dates. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await setDayHours(getDb(), (await requireAccount()).id, body.data));
}
