import { getAccountSettings, getDb, getMailPreferences, mailReaderFor, voicePeople } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireMember } from "@/lib/account";
import { voiceReady } from "@/lib/voice/model";

export const dynamic = "force-dynamic";

/** What the page needs before somebody talks: their settings, the names it may hear, and the labels they may say. */
export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const { account, user } = await requireMember();
  const db = getDb();
  const [settings, preferences, people, labels] = await Promise.all([
    getAccountSettings(db, account.id), getMailPreferences(db, user.id), voicePeople(db, account.id),
    mailReaderFor(db, account).listLabels().then((list) => list.map((label) => label.name)).catch(() => []),
  ]);
  return NextResponse.json({
    ai: voiceReady(), timezone: settings.timezone || "UTC", engine: preferences.voiceEngine, aloud: preferences.voiceAloud, words: preferences.voiceWords, people: people.known, labels,
  }, { headers: { "cache-control": "no-store" } });
}
