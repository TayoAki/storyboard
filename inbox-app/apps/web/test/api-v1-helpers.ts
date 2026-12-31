import { randomUUID } from "node:crypto";
import { createApiKey, type ApiScope, type Db } from "@app/db";
import { ACCOUNT, call, type CallOptions, type CallResult } from "./helpers";

/** Helpers for the developer API tests: a key for an account, and a call that sends it as a Bearer token. */

export const ALL_SCOPES: ApiScope[] = ["read", "rules:write", "review:write"];

export async function makeKey(db: Db, accountId = ACCOUNT, scopes: ApiScope[] = ALL_SCOPES, name = "Test key") {
  const made = await createApiKey(db, accountId, { name, scopes });
  return { id: made.key.id, token: made.token };
}

type Handler = Parameters<typeof call>[0];

/** Calls an /api/v1 handler with the key. `idem` sets the Idempotency-Key header. */
export function api(handler: Handler, token: string | null, options: CallOptions & { idem?: string } = {}): Promise<CallResult> {
  const { idem, ...rest } = options;
  return call(handler, { ...rest, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(idem ? { "idempotency-key": idem } : {}), ...rest.headers } });
}

/** A decision with no actions, for lists. `minutesAgo` sets its age. */
export async function addDecision(db: Db, accountId: string, subject: string, minutesAgo = 0): Promise<string> {
  const id = `dec_${randomUUID()}`;
  await db.query(
    `insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, created_at)
     values ($1, $2, $3, $4, 'news@shop.test', $5, 'No rule matched', 'no_match', now() - ($6 || ' minutes')::interval)`,
    [id, accountId, `sbx_${randomUUID()}`, `t_${id}`, subject, String(minutesAgo)],
  );
  return id;
}

export const errorCode = (result: CallResult): string | undefined => result.json?.error?.code;
