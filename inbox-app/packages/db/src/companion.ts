import { randomUUID } from "node:crypto";
import type { Queryable } from "./db";

/** AI answers one mailbox may use per day from the assistant beside the screens. */
export const COMPANION_DAILY_LIMIT = 300;

/** Take one answer from today's allowance. Null when it is used up. */
export async function startCompanionTurn(db: Queryable, accountId: string, userId: string): Promise<string | null> {
  const id = `turn_${randomUUID()}`;
  const rows = await db.query(
    `insert into companion_turns (id, mail_account_id, user_id)
     select $1, $2, $3 where (select count(*) from companion_turns where mail_account_id = $2 and created_at > now() - interval '1 day') < $4 returning id`,
    [id, accountId, userId, COMPANION_DAILY_LIMIT],
  );
  return rows.length ? id : null;
}

/** One answer can take several calls to the model, so the numbers add up. */
export async function countCompanionUse(db: Queryable, id: string, use: { model: string; tokensIn: number; tokensOut: number }): Promise<void> {
  await db.query("update companion_turns set model = $2, tokens_in = tokens_in + $3, tokens_out = tokens_out + $4 where id = $1", [id, use.model, Math.round(use.tokensIn) || 0, Math.round(use.tokensOut) || 0]);
}
export async function failCompanionTurn(db: Queryable, id: string, error: string): Promise<void> {
  await db.query("update companion_turns set error = $2 where id = $1", [id, error.slice(0, 500)]);
}
