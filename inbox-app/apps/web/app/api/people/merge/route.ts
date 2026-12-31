import { mergePeople } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const side = z.enum(["keep", "gone"]).optional();
const schema = z.object({ keepId: z.string().max(100), goneId: z.string().max(100), choice: z.object({ name: side, company: side, jobTitle: side, phone: side }).optional() });

/** Merge one person into another. It can be undone. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const input = await body(request, schema, "Choose two people.");
    return { mergeId: await mergePeople(db, accountId, input.keepId, input.goneId, input.choice, userId) };
  });
}
