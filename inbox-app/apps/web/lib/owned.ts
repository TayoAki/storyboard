import { getDb } from "@app/db";
import { requireAccount } from "./account";

/** True when the action belongs to the current account. */
export async function ownsAction(actionId: string): Promise<boolean> {
  const account = await requireAccount();
  const rows = await getDb().query(
    "select 1 from actions_log a join decisions d on d.id = a.decision_id where a.id = $1 and d.mail_account_id = $2",
    [actionId, account.id],
  );
  return rows.length > 0;
}
