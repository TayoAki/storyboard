import { markNotSame } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ a: z.string().max(100), b: z.string().max(100) });

/** Two entries that look alike are two people: do not suggest them again. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { a, b } = await body(request, schema, "Choose two people.");
    await markNotSame(db, accountId, a, b);
    return {};
  });
}
