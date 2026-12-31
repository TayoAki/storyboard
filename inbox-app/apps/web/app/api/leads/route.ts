import { createLead, joinTx, setFieldValues } from "@app/db";
import { z } from "zod";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";

const schema = z.object({
  contactId: z.string().max(100).optional(), email: z.string().max(300).optional(), name: z.string().max(300).nullish(), company: z.string().max(300).nullish(), stageId: z.string().max(100).optional(),
  title: z.string().max(500).optional(), value: z.number().nullish(), currency: z.string().max(10).optional(), ownerId: z.string().max(100).nullish(), source: z.string().max(300).optional(), nextStep: z.string().max(500).nullish(), nextStepOn: z.string().max(20).nullish(),
  fields: z.record(z.string().max(100), z.union([z.string().max(1000), z.boolean(), z.number(), z.null()])).optional(),
});

/** Add a lead by hand. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const { fields, ...lead } = await body(request, schema, "Say who the lead is.");
    return db.tx(async (tx) => {
      const id = await createLead(joinTx(tx), accountId, lead, userId);
      if (fields) await setFieldValues(tx, accountId, { type: "lead", id }, fields);
      return { id };
    });
  });
}
