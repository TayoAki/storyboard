import { getDb, saveMeetingSettings } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, readBody } from "../shared";

const schema = z.object({ monthsBack: z.number(), skipPeople: z.array(z.string().max(300)).max(300) });

/** What a preparation may read. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, schema);
  if (!body.ok) return body.response;
  return answer(await saveMeetingSettings(getDb(), (await requireAccount()).id, body.data));
}
