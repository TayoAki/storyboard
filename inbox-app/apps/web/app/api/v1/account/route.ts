import { getAccountSettings } from "@app/db";
import { endpoint, ok } from "@/lib/api-v1/handler";
import { toApiAccount } from "@/lib/api-v1/serialize";

/** The mailbox this key belongs to, its settings, and the key itself. */
export const GET = endpoint("read", async ({ db, account, key }) => ok(toApiAccount(account, await getAccountSettings(db, account.id), key)));
