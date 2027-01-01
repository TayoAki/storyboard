import { getDb, mailReaderFor, requestFiling } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError } from "../../mail/_lib";
import { answer } from "../../tasks/shared";

/** Have the AI go through recent mail that is in no project yet. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  try {
    return answer(await requestFiling(getDb(), account.id, mailReaderFor(getDb(), account)));
  } catch (error) {
    return mailError(error);
  }
}
