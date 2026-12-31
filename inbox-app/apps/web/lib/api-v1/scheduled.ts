import { changeScheduled, type ScheduleChange } from "@app/db";
import { ApiError } from "./errors";
import type { ApiContext } from "./handler";

/** One change through the same command the Scheduled screen uses, recorded in the email's timeline as made by this key. */
export async function changeOneViaApi({ db, account, key }: ApiContext, change: ScheduleChange) {
  const [result] = await changeScheduled(db, account.id, [change], { name: `API key “${key.name}”`, apiKeyId: key.id });
  if (!result || result.outcome === "not_found") throw new ApiError("not_found", "No action with that id in this account.");
  if (result.outcome === "not_scheduled") throw new ApiError("not_scheduled", result.message);
  if (result.outcome === "bad_time") throw new ApiError("validation_failed", result.message, [{ path: "runAt", message: result.message! }]);
  if (!result.ok) throw new Error(result.message ?? "The change could not be recorded.");
  return result;
}
