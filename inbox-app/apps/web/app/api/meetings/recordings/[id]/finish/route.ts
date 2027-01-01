import { finishRecording, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../../shared";

/** The meeting is over and every piece has arrived: have the notes written. */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ seconds: z.number().min(0) }));
  if (!body.ok) return body.response;
  return answer(await finishRecording(getDb(), (await requireAccount()).id, await idOf(route), body.data.seconds));
}
