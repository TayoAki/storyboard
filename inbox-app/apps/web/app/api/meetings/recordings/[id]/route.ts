import { deleteRecording, getDb, getRecording, RECORDING_NOT_FOUND } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, idOf, refuse, type RouteId } from "../../shared";

/** How far it is. */
export async function GET(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const recording = await getRecording(getDb(), (await requireAccount()).id, await idOf(route));
  return recording ? NextResponse.json({ id: recording.id, status: recording.status, seconds: recording.seconds }) : refuse(404, RECORDING_NOT_FOUND);
}

/** Delete what was said and the summary. */
export async function DELETE(_request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return answer(await deleteRecording(getDb(), (await requireAccount()).id, await idOf(route)));
}
