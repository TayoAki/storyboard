import { deleteContacts, joinTx, PeopleError, setFieldValues, updateContact } from "@app/db";
import { body, peopleRoute, type IdContext } from "@/app/api/people/_lib";
import { devAccessDenied } from "@/lib/account";
import { personSchema } from "../_person";

/** Change a person: their details, addresses and own fields, all or nothing. */
export async function PUT(request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    const { id } = await params;
    const input = await body(request, personSchema, "Enter at least an email address.");
    await db.tx(async (tx) => {
      await updateContact(joinTx(tx), accountId, id, { ...input, name: input.name ?? null });
      if (input.fields) await setFieldValues(tx, accountId, { type: "contact", id }, input.fields);
    });
    return {};
  });
}

/** Delete a person with their notes, leads and sequences. Their mail is not touched. */
export async function DELETE(_request: Request, { params }: IdContext) {
  const denied = devAccessDenied();
  if (denied) return denied;
  return peopleRoute(async ({ db, accountId }) => {
    if ((await deleteContacts(db, accountId, [(await params).id])) === 0) throw new PeopleError("That person was not found.", 404);
    return {};
  });
}
