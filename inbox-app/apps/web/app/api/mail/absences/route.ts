import { getDb, saveAbsence } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../_input";
import { absenceSchema } from "./schema";

/** Plan an absence, or start one now. Replies are sent by the worker, once per person: see features/mail-vacation.ts. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, absenceSchema, "Check the days and the text.");
  if ("refused" in input) return input.refused;
  return saved(await saveAbsence(getDb(), (await requireAccount()).id, input.value), "That absence was not found.");
}
