import { decodeCursor as decodeActivityCursor, listActivity, type ActivityFilters } from "@app/db";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, parseWith } from "@/lib/api-v1/handler";
import { pageBody, readPage } from "@/lib/api-v1/pagination";
import { activityQuerySchema } from "@/lib/api-v1/schemas";
import { toApiDecision } from "@/lib/api-v1/serialize";

/** What the app decided for each email, newest first, with the filters of the Activity screen. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  const { limit: _limit, cursor: _cursor, undoable, tz, ...rest } = parseWith(activityQuerySchema, Object.fromEntries(query));
  const filters: ActivityFilters = { ...rest };
  if (undoable === "true") filters.undoable = true;
  if (tz && (filters.from || filters.to)) filters.tz = tz;
  const page = readPage(query);
  if (page.cursor && !decodeActivityCursor(page.cursor)) throw new ApiError("invalid_cursor");
  const result = await listActivity(db, account.id, filters, { before: page.cursor, limit: page.limit });
  return { body: pageBody(result.rows.map(toApiDecision), result.nextCursor) };
});
