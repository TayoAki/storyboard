import { createContact, findPeople, joinTx, setFieldValues } from "@app/db";
import { body, peopleRoute } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { personSchema } from "./_person";

/** A few people by name or address, for a “find a person” box. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const q = new URL(request.url).searchParams.get("q")?.slice(0, 200) ?? "";
    return { people: await findPeople(db, accountId, q) };
  });
}

/** Add a person by hand. */
export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId, userId }) => {
    const input = await body(request, personSchema, "Enter at least an email address.");
    return db.tx(async (tx) => {
      const id = await createContact(joinTx(tx), accountId, { ...input, name: input.name ?? null, companyId: input.companyId ?? (input.companyId === null ? null : undefined) }, userId);
      if (input.fields) await setFieldValues(tx, accountId, { type: "contact", id }, input.fields);
      return { id };
    });
  });
}
