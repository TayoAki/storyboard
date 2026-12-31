import { deleteCompany, joinTx, setFieldValues, updateCompany } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({ name: z.string().max(300), domain: z.string().max(300).nullish(), about: z.string().max(5000).nullish(), fields: z.record(z.string().max(100), z.union([z.string().max(1000), z.boolean(), z.number(), z.null()])).optional() });

/** Change a company. */
export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { id } = await params;
    const { fields, ...company } = await body(request, schema, "Give the company a name.");
    await db.tx(async (tx) => {
      await updateCompany(joinTx(tx), accountId, id, company);
      if (fields) await setFieldValues(tx, accountId, { type: "company", id }, fields);
    });
    return {};
  });
}

/** Delete a company. Its people stay, and mail does not make it again. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deleteCompany(db, accountId, (await params).id);
    return {};
  });
}
