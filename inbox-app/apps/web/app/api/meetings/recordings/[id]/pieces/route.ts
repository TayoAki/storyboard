import { isHintEcho, isNoise, namesHint, RECORDING_LIMITS } from "@app/core";
import { addRecordingLine, getDb, getMailPreferences, getMeeting, getRecording, RECORDING_NOT_FOUND, voicePeople, type NewLine } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireMember } from "@/lib/account";
import { useModel } from "@/lib/voice/allowed";
import { hear } from "@/lib/voice/model";
import { answer, idOf, type RouteId } from "../../../shared";

export const dynamic = "force-dynamic";

const place = z.object({ track: z.enum(["me", "them", "room"]), at: z.coerce.number().int().min(0).max(RECORDING_LIMITS.hours * 3_600_000), long: z.coerce.number().int().min(1).max((RECORDING_LIMITS.pieceSeconds + 1) * 1_000), language: z.string().regex(/^[a-z]{2}$/).optional() });
const MOST_BYTES = 1_100_000;

/**
 * One stretch of talking. Either its sound, which is turned into words and
 * forgotten, or the words themselves when they were found on the person's own
 * computer.
 */
export async function POST(request: Request, route: RouteId) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const member = await requireMember();
  const [db, id] = [getDb(), await idOf(route)];
  const recording = await getRecording(db, member.account.id, id);
  if (!recording) return refuse(404, RECORDING_NOT_FOUND);
  const where = place.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!where.success) return refuse(400, "That piece of the recording could not be read.");
  const { track, at: atMs, long: longMs, language } = where.data;
  if (recording.status !== "recording") return refuse(409, "This recording is already finished.", { code: "finished" });
  const keep = async (text: string) => {
    const line: NewLine = { track, atMs, longMs, text: isNoise(text) ? "" : text };
    const kept = await addRecordingLine(db, member.account.id, id, line);
    return kept.ok ? NextResponse.json({ text: line.text }, { headers: { "cache-control": "no-store" } }) : answer(kept);
  };

  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (Number(request.headers.get("content-length")) > MOST_BYTES) return refuse(413, "That piece of the recording is too long.");
  if (type === "application/json") {
    const words = z.object({ text: z.string().max(RECORDING_LIMITS.textPerPiece * 2) }).safeParse(await request.json().catch(() => null));
    return words.success ? keep(words.data.text) : refuse(400, "That piece of the recording could not be read.");
  }
  if (type !== "audio/wav") return refuse(415, "This kind of recording is not supported.");
  const sound = new Uint8Array(await request.arrayBuffer());
  if (sound.length <= 44) return refuse(400, "The recording is empty.");
  if (sound.length > MOST_BYTES) return refuse(413, "That piece of the recording is too long.");
  return useModel(db, member, "meeting", longMs / 1_000, async () => {
    const [{ voiceWords }, people, meeting] = await Promise.all([getMailPreferences(db, member.user.id), voicePeople(db, member.account.id), getMeeting(db, member.account.id, recording.meetingId)]);
    const names = [...(meeting?.people.map((person) => person.name).filter(Boolean) ?? []), ...voiceWords, ...people.known];
    const { text, used } = await hear({ sound, format: "wav", hint: namesHint(names), language, signal: request.signal });
    return { used, answer: await keep(isHintEcho(text, names) ? "" : text) };
  });
}
