import { revokeApiKey } from "@app/db";
import { NextResponse } from "next/server";
import { audit, bad, NOT_OWNER, requirePersonWithMailbox } from "@/lib/security/person";

/** Revoke one API key of the open mailbox, at once. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const person = await requirePersonWithMailbox();
  if (person instanceof NextResponse) return person;
  const { id } = await context.params;
  const [known] = await person.db.query<{ name: string }>("select name from api_keys where id = $1 and mail_account_id = $2 and revoked_at is null", [id, person.account.id]);
  if (!known) return bad("That key was not found, or was revoked already.", 404);
  if (!person.owner) return bad(NOT_OWNER, 403);
  await revokeApiKey(person.db, person.account.id, id);
  await audit(person, "api_key_revoked", { key: known.name, mailbox: person.account.email });
  return NextResponse.json({ ok: true });
}
