import { listReviewPage } from "@app/db";
import { endpoint, parseWith } from "@/lib/api-v1/handler";
import { decodeCursor, encodeCursor, pageBody, readPage } from "@/lib/api-v1/pagination";
import { pageQuerySchema } from "@/lib/api-v1/schemas";
import { toApiReviewItem } from "@/lib/api-v1/serialize";

/** Actions waiting for approval, newest email first. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  parseWith(pageQuerySchema, Object.fromEntries(query));
  const { limit, cursor } = readPage(query);
  const place = cursor ? decodeCursor(cursor, ["string", "string", "number"]) : null;
  const rows = await listReviewPage(db, account.id, { limit: limit + 1, after: place ? { at: String(place[0]), decisionId: String(place[1]), position: Number(place[2]) } : null });
  const kept = rows.slice(0, limit);
  const last = kept[kept.length - 1];
  return { body: pageBody(kept.map(toApiReviewItem), rows.length > limit && last ? encodeCursor([last.created_text, last.decision_id, last.position]) : null) };
});
