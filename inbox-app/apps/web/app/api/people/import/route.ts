import { CSV_LIMITS } from "@app/core";
import { checkPeopleImport, importPeople } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({
  filename: z.string().max(300), csv: z.string().max(CSV_LIMITS.bytes + 1), mapping: z.array(z.string().max(100)).max(200), existing: z.enum(["fill", "replace", "skip"]), /** Only say what would happen. */ check: z.boolean().optional(),
});

/** Bring people in from a CSV file, or check what that would do. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const { check, ...input } = await body(request, schema, "Choose a CSV file of up to 2 MB and say what its columns are.", CSV_LIMITS.bytes * 2);
    return check ? checkPeopleImport(db, accountId, input) : { id: await importPeople(db, accountId, input, userId) };
  });
}
