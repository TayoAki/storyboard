import { chooseRecording, getDb, getRecordSettings, wakeNotetaker } from "@app/db";
import { z } from "zod";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, readBody, type RouteId } from "../../shared";

/** Record this one meeting, or not, whatever the settings say. The notetaker hears of it at once. */
export async function PUT(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, z.object({ on: z.boolean() }));
  if (!body.ok) return body.response;
  const db = getDb();
  const { id } = await requireAccount();
  const chosen = await chooseRecording(db, id, await idOf(route), body.data.on);
  if (chosen.ok && (!body.data.on || (await getRecordSettings(db, id)).bot)) await wakeNotetaker(db, id);
  return answer(chosen);
}
