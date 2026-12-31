import { listSenders } from "@app/db";
import { endpoint, parseWith } from "@/lib/api-v1/handler";
import { pageBody, pageInMemory, readPage } from "@/lib/api-v1/pagination";
import { sendersQuerySchema } from "@/lib/api-v1/schemas";
import { toApiSender } from "@/lib/api-v1/serialize";

/** Who writes to this mailbox, busiest first, with what became of their mail. */
export const GET = endpoint("read", async ({ db, account, query }) => {
  const { status } = parseWith(sendersQuerySchema, Object.fromEntries(query));
  const senders = (await listSenders(db, account.id)).filter((sender) => !status || sender.status === status);
  // Busiest first; the id breaks ties so the order is total.
  const { data, nextCursor } = pageInMemory(senders, readPage(query), (sender) => [sender.total, sender.id], ["number", "string"], (a, b) =>
    a[0] !== b[0] ? Number(b[0]) - Number(a[0]) : a[1]! < b[1]! ? -1 : a[1]! > b[1]! ? 1 : 0,
  );
  return { body: pageBody(data.map(toApiSender), nextCursor) };
});
