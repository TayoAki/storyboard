import { chooseRecording, getDb } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../shared";

/** Offer to record this one meeting, or not, whatever the settings say. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ on: z.boolean() }));
  if (!body.ok) return body.response;
  return answer(await chooseRecording(getDb(), (await requireAccount()).id, await idOf(route), body.data.on));
}
