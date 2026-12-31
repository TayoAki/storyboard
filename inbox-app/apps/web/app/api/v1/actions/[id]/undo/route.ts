import { requestUndoViaApi } from "@app/db";
import { z } from "zod";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, ok, parseWith } from "@/lib/api-v1/handler";

/** Ask for an applied, reversible action to be undone. The worker reverses it within moments. */
export const POST = endpoint("review:write", async ({ db, account, key, params, body }) => {
  parseWith(z.strictObject({}), body ?? {}, "Undo takes no body.");
  const id = params.id!;
  const outcome = await requestUndoViaApi(db, { accountId: account.id, actionId: id, keyId: key.id, keyName: key.name });
  if (outcome === "not_found") throw new ApiError("not_found", "No action with that id in this account.");
  if (outcome === "not_undoable") throw new ApiError("not_undoable");
  return ok({ id, outcome: "undo_requested" }, { status: 202, resource: `action:${id}` });
});
