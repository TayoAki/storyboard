import { getDb, getMailPreferences, saveMailPreferences, TRANSLATE_LANGUAGES } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { refuse } from "@/components/compose/server";
import { changedKeys, keyProblems } from "@/components/mail/shortcuts";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../_input";

const schema = z.object({
  bodyFormat: z.enum(["plain", "formatted"]).optional(),
  pictures: z.enum(["ask", "never"]).optional(),
  textSize: z.union([z.literal(100), z.literal(115), z.literal(130)]).optional(),
  markRead: z.enum(["opened", "by_hand"]).optional(),
  afterDone: z.enum(["list", "next"]).optional(),
  translateTo: z.enum(TRANSLATE_LANGUAGES).optional(),
  shortcutsOn: z.boolean().optional(),
  shortcuts: z.record(z.string().max(30), z.string().max(12)).optional(),
}).strict();

export async function GET() {
  const denied = devAccessDenied();
  if (denied) return denied;
  return NextResponse.json({ preferences: await getMailPreferences(getDb(), (await requireAccount()).id) });
}

/** Change how mail is shown and handled. Only what is sent changes. */
export async function PUT(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Those settings could not be read.");
  if ("refused" in input) return input.refused;
  const { shortcuts, ...rest } = input.value;
  const problem = shortcuts && Object.values(keyProblems(shortcuts))[0];
  if (problem) return refuse(400, problem, { problems: keyProblems(shortcuts!) });
  const account = await requireAccount();
  return NextResponse.json({ ok: true, preferences: await saveMailPreferences(getDb(), account.id, { ...rest, ...(shortcuts ? { shortcuts: changedKeys(shortcuts) } : {}) }) });
}
