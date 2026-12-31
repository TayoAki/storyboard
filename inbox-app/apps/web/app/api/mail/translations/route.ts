import { getDb, mailReaderFor, requestTranslation, TRANSLATE_LANGUAGES } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { idField, refuse } from "@/components/compose/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput } from "../_input";
import { mailError } from "../_lib";

const schema = z.object({ messageId: idField, language: z.enum(TRANSLATE_LANGUAGES) });

/** Ask for a translation of one email. The worker makes it; follow it at /api/mail/translations/[id]. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, schema, "Choose an email and a language.");
  if ("refused" in input) return input.refused;
  const account = await requireAccount();
  const db = getDb();
  let subject: string;
  try {
    // Read first: only an email that is in this mailbox can be asked about.
    subject = (await mailReaderFor(db, account).getMessage(input.value.messageId)).subject;
  } catch (error) {
    return mailError(error);
  }
  const translation = await requestTranslation(db, { accountId: account.id, subject, ...input.value });
  return translation ? NextResponse.json({ ok: true, translation }) : refuse(400, "Choose a language from the list.");
}
