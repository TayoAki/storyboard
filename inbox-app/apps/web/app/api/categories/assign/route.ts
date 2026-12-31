import { assignByUser, getDb, releaseSenders } from "@app/db";
import { z } from "zod";
import { readBody, withAccount } from "../_lib";
import { devAccessDenied } from "@/lib/account";

const ids = z.array(z.string().min(1).max(100)).min(1).max(500);
const schema = z.union([
  /** Null: the user wants no category, and rules and the AI leave it that way. */
  z.object({ senderIds: ids, categoryId: z.string().min(1).max(100).nullable() }),
  /** Forget the choice, so rules and the AI may sort these senders again. */
  z.object({ senderIds: ids, release: z.literal(true) }),
]);

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return withAccount(async (accountId) => {
    const body = await readBody(request, schema, "Choose between 1 and 500 senders, and a category.");
    return { ok: true, ...("release" in body ? await releaseSenders(getDb(), accountId, body.senderIds) : await assignByUser(getDb(), accountId, body.senderIds, body.categoryId)) };
  });
}
