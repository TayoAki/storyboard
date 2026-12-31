import { decodeCursor, listScheduled } from "@app/db";
import { ApiError } from "@/lib/api-v1/errors";
import { endpoint, parseWith } from "@/lib/api-v1/handler";
import { pageBody, readPage } from "@/lib/api-v1/pagination";
import { pageQuerySchema } from "@/lib/api-v1/schemas";
import { toApiScheduled } from "@/lib/api-v1/serialize";

/** Delayed actions waiting for their time, soonest first. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  parseWith(pageQuerySchema, Object.fromEntries(query));
  const page = readPage(query);
  if (page.cursor && !decodeCursor(page.cursor)) throw new ApiError("invalid_cursor");
  const { items, nextCursor } = await listScheduled(db, account.id, page);
  return { body: pageBody(items.map(toApiScheduled), nextCursor) };
});
