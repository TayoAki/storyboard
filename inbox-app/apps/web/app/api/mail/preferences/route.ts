import { getDb, getMailPreferences, saveMailPreferences, TRANSLATE_LANGUAGES, VOICE_WORD_LIMITS } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { changedKeys, keyProblems } from "@/components/mail/shortcuts";
import { currentUser, devAccessDenied, notSignedIn } from "@/lib/account";
import { readInput } from "../_input";

const schema = z.object({
  bodyFormat: z.enum(["plain", "formatted"]).optional(),
  pictures: z.enum(["ask", "never"]).optional(),
  textSize: z.union([z.literal(100), z.literal(115), z.literal(130)]).optional(),
  markRead: z.enum(["opened", "by_hand"]).optional(),
  afterDone: z.enum(["list", "next"]).optional(),
  translateTo: z.enum(TRANSLATE_LANGUAGES).optional(),
  oneRow: z.boolean().optional(),
  shortcutsOn: z.boolean().optional(),
  shortcuts: z.record(z.string().max(30), z.string().max(12)).optional(),
  voiceOn: z.boolean().optional(),
  voiceEngine: z.enum(["best", "browser", "device"]).optional(),
  voiceAloud: z.boolean().optional(),
  voiceWords: z.array(z.string().trim().min(1).max(VOICE_WORD_LIMITS.chars)).max(VOICE_WORD_LIMITS.words).transform((words) => [...new Set(words)]).optional(),
}).strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const user = await currentUser();
  return user ? NextResponse.json({ preferences: await getMailPreferences(getDb(), user.id) }) : notSignedIn();
}

/** Change how mail is shown to this person, in every mailbox. Only what is sent changes. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Those settings could not be read.");
  if ("refused" in input) return input.refused;
  const { shortcuts, ...rest } = input.value;
  const problem = shortcuts && Object.values(keyProblems(shortcuts))[0];
  if (problem) return refuse(400, problem, { problems: keyProblems(shortcuts!) });
  const user = await currentUser();
  if (!user) return notSignedIn();
  return NextResponse.json({ ok: true, preferences: await saveMailPreferences(getDb(), user.id, { ...rest, ...(shortcuts ? { shortcuts: changedKeys(shortcuts) } : {}) }) });
}
