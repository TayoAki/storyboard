import { attributeDecisionToApiKey, bulkDecide, type BulkItem, type BulkResult } from "@app/db";
import { ApiError } from "./errors";
import type { ApiContext } from "./handler";

const RECIPIENT_FIELDS = new Set(["to", "cc", "bcc", "from", "recipient", "recipients", "replyTo", "reply_to"]);

/**
 * Refuses, by name, any attempt to say who an email goes to. The schema has
 * no such field and the database command only ever copies subject and body,
 * so this adds nothing to safety: it gives a caller a clear answer instead of
 * a generic "unknown field".
 */
export function refuseRecipientEdits(body: unknown): void {
  const check = (edited: unknown) => {
    if (edited && typeof edited === "object" && Object.keys(edited).some((name) => RECIPIENT_FIELDS.has(name))) throw new ApiError("recipient_not_editable");
  };
  if (!body || typeof body !== "object") return;
  check(body);
  check((body as { edited?: unknown }).edited);
  const items = (body as { items?: unknown }).items;
  if (Array.isArray(items)) for (const item of items) { check(item); check((item as { edited?: unknown } | null)?.edited); }
}

/**
 * Approve or reject through the same command the review screen uses
 * (bulkDecide), then mark each decision this request made with the key that
 * made it.
 */
export async function decideViaApi({ db, account, key, actor }: ApiContext, items: BulkItem[]): Promise<BulkResult[]> {
  const results = await bulkDecide(db, account.id, items, { actor, via: "api" });
  for (const result of results) {
    if (result.outcome !== "approved" && result.outcome !== "rejected") continue;
    await attributeDecisionToApiKey(db, { accountId: account.id, actionId: result.id, kind: result.outcome, keyId: key.id, keyName: key.name });
  }
  return results;
}

/** One decision: the answer for a single-item route, or the error it maps to. */
export async function decideOneViaApi(context: ApiContext, item: BulkItem) {
  const [result] = await decideViaApi(context, [item]);
  if (!result || result.outcome === "not_found") throw new ApiError("not_found", "No action with that id in this account.");
  if (result.outcome === "not_waiting") throw new ApiError("not_waiting", result.message);
  if (result.outcome === "not_allowed") throw new ApiError("not_permitted", result.message);
  if (result.outcome === "invalid_edit") throw new ApiError("validation_failed", result.message);
  if (!result.ok) throw new Error(result.message ?? "The decision could not be recorded.");
  return { id: result.id, outcome: result.outcome };
}
