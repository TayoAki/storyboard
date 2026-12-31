import { deleteLead, joinTx, setFieldValues, updateLead } from "@app/db";
import { z } from "zod";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({
  title: z.string().max(500).optional(), value: z.number().nullish(), currency: z.string().max(10).optional(), ownerId: z.string().max(100).nullish(), source: z.string().max(300).optional(), nextStep: z.string().max(500).nullish(), nextStepOn: z.string().max(20).nullish(),
  fields: z.record(z.string().max(100), z.union([z.string().max(1000), z.boolean(), z.number(), z.null()])).optional(),
});

/** Change a lead’s details. */
export async function PATCH(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const { id } = await params;
    const { fields, ...values } = await body(request, schema, "Something in the form is not right.");
    await db.tx(async (tx) => {
      await updateLead(joinTx(tx), accountId, id, values, userId);
      if (fields) await setFieldValues(tx, accountId, { type: "lead", id }, fields);
    });
    return {};
  });
}

/** Delete a lead. The person stays. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    await deleteLead(db, accountId, (await params).id);
    return {};
  });
}
