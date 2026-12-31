import { addDoNotContact } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ entries: z.array(z.string().max(300)).min(1).max(5000), note: z.string().max(300).nullish() });

/** Put addresses or domains on the do-not-contact list. Their sequences stop at once. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { entries, note } = await body(request, schema, "Enter at least one address or domain.");
    return addDoNotContact(db, accountId, entries, { note });
  });
}
