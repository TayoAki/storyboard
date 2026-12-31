import { listPeople } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ filter: z.record(z.string(), z.unknown()) });

/** Who some conditions would find now: how many, and the first few. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { people, total } = await listPeople(db, accountId, (await body(request, schema, "Choose a condition.")).filter, { pageSize: 8 });
    return { total, people: people.map(({ id, name, email, companyName }) => ({ id, name, email, companyName })) };
  });
}
