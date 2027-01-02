import { isHintEcho, isNoise, namesHint } from "@app/core";
import { getMailPreferences, voicePeople, type Db } from "@app/db";
import { NextResponse } from "next/server";
import { useModel } from "./allowed";
import { hear } from "./model";

/** The words of one recording, with the names this person knows. The recording is held in memory for as long as this takes and is not kept. */
export const listen = (db: Db, who: { account: { id: string }; user: { id: string } }, input: { sound: Uint8Array; format: string; seconds: number; language?: string; signal: AbortSignal }): Promise<Response> =>
  useModel(db, who, "hear", input.seconds, async () => {
    const [{ voiceWords }, people] = await Promise.all([getMailPreferences(db, who.user.id), voicePeople(db, who.account.id)]);
    const names = [...voiceWords, ...people.known, ...people.others];
    const { text, used } = await hear({ sound: input.sound, format: input.format, hint: namesHint(names), language: input.language, signal: input.signal });
    return { used, answer: NextResponse.json({ text: isNoise(text) || isHintEcho(text, names) ? "" : text.slice(0, 5000) }, { headers: { "cache-control": "no-store" } }) };
  });
