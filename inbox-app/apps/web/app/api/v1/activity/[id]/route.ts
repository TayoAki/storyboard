import { getDecisionDetail } from "@app/db";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, ok } from "@/lib/api-v1/handler";
import { toApiDecisionDetail } from "@/lib/api-v1/serialize";

/** One decision with its actions and what was done to them. */
export const GET = endpoint("read", async ({ db, account, params }) => {
  const detail = await getDecisionDetail(db, account.id, params.id!);
  if (!detail) throw new ApiError("not_found", "No decision with that id in this account.");
  return ok(toApiDecisionDetail(detail));
});
