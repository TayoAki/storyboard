import { getDb, saveSignature } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../_input";
import { signatureSchema } from "./schema";

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, signatureSchema, "That signature could not be read.");
  if ("refused" in input) return input.refused;
  return saved(await saveSignature(getDb(), (await requireAccount()).id, input.value), "That signature was not found.");
}
