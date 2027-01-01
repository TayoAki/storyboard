import type { Queryable } from "../db";
import { adminQuery } from "./columns";

/** How many built-in test mailboxes there are, sample data included. */
export async function countTestMailboxes(db: Queryable): Promise<number> {
  return (await adminQuery<{ n: number }>(db, "select count(*)::int as n from mail_accounts a where a.provider = 'sandbox'"))[0]!.n;
}
