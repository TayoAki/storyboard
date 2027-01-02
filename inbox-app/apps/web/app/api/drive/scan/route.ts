import { getDb, requestDriveScan } from "@app/db";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { answer, planLacks } from "../shared";

/** Let the AI look at the last attachments. Nothing is saved before the person says so. */
export async function POST() {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  return (await planLacks(account.id)) ?? answer(await requestDriveScan(getDb(), account.id));
}
