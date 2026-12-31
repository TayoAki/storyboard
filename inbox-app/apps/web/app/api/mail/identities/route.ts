import { getDb, mailDetailsFor, saveIdentity } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { readInput, saved } from "../_input";
import { mailError } from "../_lib";
import { identitySchema } from "./schema";

/** Add a name and address to write as. The mail service decides which addresses are allowed. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = await readInput(request, identitySchema, "That name and address could not be read.");
  if ("refused" in input) return input.refused;
  const account = await requireAccount();
  try {
    return saved(await saveIdentity(getDb(), account.id, input.value, await mailDetailsFor(getDb(), account).listSendAs()), "That was not found.");
  } catch (error) {
    return mailError(error);
  }
}
