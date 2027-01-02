import { getDb } from "@app/db";
import { refuse } from "@/components/compose/server";
import { devAccessDenied, requireMember } from "@/lib/account";
import { listen } from "@/lib/voice/listen";
import { HEAR_LIMITS, SOUND_TYPES } from "@/lib/voice/model";

export const dynamic = "force-dynamic";

/** A recording in, its words out. The recording is held in memory for as long as this takes and is not kept. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const member = await requireMember();
  const format = SOUND_TYPES[(request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()];
  if (!format) return refuse(415, "This kind of recording is not supported.");
  const query = new URL(request.url).searchParams;
  const seconds = Number(query.get("seconds"));
  const tooLong = "That was too long. Talk for up to two minutes at a time.";
  if (!(seconds > 0 && seconds <= HEAR_LIMITS.seconds)) return refuse(seconds > 0 ? 413 : 400, seconds > 0 ? tooLong : "The recording could not be read.");
  if (Number(request.headers.get("content-length")) > HEAR_LIMITS.bytes) return refuse(413, tooLong);
  const sound = new Uint8Array(await request.arrayBuffer());
  if (sound.length === 0) return refuse(400, "The recording is empty.");
  if (sound.length > HEAR_LIMITS.bytes) return refuse(413, tooLong);
  const language = /^[a-z]{2}$/.exec(query.get("language") ?? "")?.[0];

  return listen(getDb(), member, { sound, format, seconds, language, signal: request.signal });
}
