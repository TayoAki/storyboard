import { deleteContacts, tagPeople } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const ids = z.array(z.string().max(100)).min(1).max(1000);
const schema = z.discriminatedUnion("do", [z.object({ do: z.literal("delete"), ids }), z.object({ do: z.literal("tag"), ids, tagId: z.string().max(100), on: z.boolean() })]);

/** One change to several people. Ids of another mailbox are passed over. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const input = await body(request, schema, "Choose people and what to do with them.");
    return { changed: input.do === "delete" ? await deleteContacts(db, accountId, input.ids) : await tagPeople(db, accountId, input.ids, input.tagId, input.on) };
  });
}
