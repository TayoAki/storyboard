import { createCompany, joinTx, setFieldValues } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300), domain: z.string().max(300).nullish(), about: z.string().max(5000).nullish(), fields: z.record(z.string().max(100), z.union([z.string().max(1000), z.boolean(), z.number(), z.null()])).optional() });

/** Add a company by hand. People already known at its domain join it. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { fields, ...company } = await body(request, schema, "Give the company a name.");
    return db.tx(async (tx) => {
      const id = await createCompany(joinTx(tx), accountId, company);
      if (fields) await setFieldValues(tx, accountId, { type: "company", id }, fields);
      return { id };
    });
  });
}
