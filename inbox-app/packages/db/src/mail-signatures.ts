import { randomUUID } from "node:crypto";
import type { SendAsAddress } from "@app/mail";
import type { Db, Queryable } from "./db";

/** Signatures, and the names and addresses a person writes as. */
export type Signature = { id: string; name: string; body: string; updatedAt: Date; /** Used by default for these. */ forNew: boolean; forReplies: boolean };
export type Identity = { id: string; email: string; name: string; signatureId: string | null; isDefault: boolean };
export const SIGNATURE_LIMITS = { name: 60, body: 2000, count: 20, identities: 20, displayName: 80 } as const;
type Result = { ok: true; id: string } | { ok: false; error: string };

const isDuplicate = (error: unknown) => (error as { code?: string }).code === "23505";
const toSignature = (row: any): Signature => ({ id: row.id, name: row.name, body: row.body, updatedAt: row.updated_at, forNew: row.for_new ?? false, forReplies: row.for_replies ?? false });
const SIGNATURE = `select s.*, d.new_id = s.id as for_new, d.reply_id = s.id as for_replies from mail_signatures s left join mail_signature_defaults d on d.mail_account_id = s.mail_account_id`;

export async function listSignatures(db: Queryable, accountId: string): Promise<Signature[]> {
  return (await db.query(`${SIGNATURE} where s.mail_account_id = $1 order by lower(s.name)`, [accountId])).map(toSignature);
}
export async function getSignature(db: Queryable, accountId: string, id: string): Promise<Signature | null> {
  const [row] = await db.query(`${SIGNATURE} where s.mail_account_id = $1 and s.id = $2`, [accountId, id]);
  return row ? toSignature(row) : null;
}

/** Null: no such signature in this mailbox. */
export async function saveSignature(db: Db, accountId: string, input: { id?: string; name: string; body: string; forNew: boolean; forReplies: boolean }): Promise<Result | null> {
  const name = input.name.trim();
  const body = input.body.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  if (!name || name.length > SIGNATURE_LIMITS.name) return { ok: false, error: `Give it a name of up to ${SIGNATURE_LIMITS.name} characters.` };
  if (!body || body.length > SIGNATURE_LIMITS.body) return { ok: false, error: `Write the signature, up to ${SIGNATURE_LIMITS.body} characters.` };
  try {
    return await db.tx(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`signatures:${accountId}`]);
      let id = input.id;
      if (id) {
        if ((await tx.query("update mail_signatures set name = $3, body = $4, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, name, body])).length === 0) return null;
      } else {
        const [row] = await tx.query<{ n: number }>("select count(*)::int as n from mail_signatures where mail_account_id = $1", [accountId]);
        if (row!.n >= SIGNATURE_LIMITS.count) return { ok: false as const, error: `You can keep up to ${SIGNATURE_LIMITS.count} signatures.` };
        id = `sig_${randomUUID()}`;
        await tx.query("insert into mail_signatures (id, mail_account_id, name, body) values ($1, $2, $3, $4)", [id, accountId, name, body]);
      }
      await tx.query("insert into mail_signature_defaults (mail_account_id) values ($1) on conflict do nothing", [accountId]);
      // Switching it on here takes it from another signature; switching it off leaves none.
      for (const [column, wanted] of [["new_id", input.forNew], ["reply_id", input.forReplies]] as const) {
        await tx.query(`update mail_signature_defaults set ${column} = case when $3 then $2 when ${column} = $2 then null else ${column} end where mail_account_id = $1`, [accountId, id, wanted]);
      }
      return { ok: true as const, id };
    });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, error: `You already have a signature called “${name}”.` };
    throw error;
  }
}
export const deleteSignature = async (db: Queryable, accountId: string, id: string): Promise<boolean> =>
  (await db.query("delete from mail_signatures where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;

// ---- writing as -------------------------------------------------------------

const toIdentity = (row: any): Identity => ({ id: row.id, email: row.email, name: row.name, signatureId: row.signature_id, isDefault: row.is_default });
export async function listIdentities(db: Queryable, accountId: string): Promise<Identity[]> {
  return (await db.query("select * from mail_identities where mail_account_id = $1 order by is_default desc, email, name", [accountId])).map(toIdentity);
}
export async function getIdentity(db: Queryable, accountId: string, id: string): Promise<Identity | null> {
  const [row] = await db.query("select * from mail_identities where mail_account_id = $1 and id = $2", [accountId, id]);
  return row ? toIdentity(row) : null;
}

/** A name for a header line: one line, and none of the characters that could end the name and start an address. */
const cleanName = (name: string) => name.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff<>"\\,;:@()[\]]/g, " ").replace(/\s+/g, " ").trim();

/**
 * Add or change one. `allowed` is what the mail service says this mailbox may
 * send as: nothing else can be saved, so the app can never be used to write
 * under somebody else's address. Null: no such identity in this mailbox.
 */
export async function saveIdentity(db: Db, accountId: string, input: { id?: string; email: string; name: string; signatureId?: string | null; isDefault: boolean }, allowed: SendAsAddress[]): Promise<Result | null> {
  const email = input.email.trim().toLowerCase();
  if (!allowed.some((entry) => entry.email.toLowerCase() === email)) return { ok: false, error: "Your mail service does not let this mailbox send as that address. Add it there first." };
  const name = cleanName(input.name);
  if (name.length > SIGNATURE_LIMITS.displayName) return { ok: false, error: `Use a name of at most ${SIGNATURE_LIMITS.displayName} characters.` };
  try {
    return await db.tx(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`identities:${accountId}`]);
      if (input.signatureId && !(await getSignature(tx, accountId, input.signatureId))) return { ok: false as const, error: "That signature is no longer there." };
      if (input.id && !(await getIdentity(tx, accountId, input.id))) return null;
      if (input.isDefault) await tx.query("update mail_identities set is_default = false where mail_account_id = $1 and is_default", [accountId]);
      if (input.id) {
        await tx.query("update mail_identities set email = $3, name = $4, signature_id = $5, is_default = $6 where id = $1 and mail_account_id = $2", [input.id, accountId, email, name, input.signatureId ?? null, input.isDefault]);
        return { ok: true as const, id: input.id };
      }
      const [row] = await tx.query<{ n: number }>("select count(*)::int as n from mail_identities where mail_account_id = $1", [accountId]);
      if (row!.n >= SIGNATURE_LIMITS.identities) return { ok: false as const, error: `You can keep up to ${SIGNATURE_LIMITS.identities}.` };
      const id = `idn_${randomUUID()}`;
      await tx.query("insert into mail_identities (id, mail_account_id, email, name, signature_id, is_default) values ($1, $2, $3, $4, $5, $6)", [id, accountId, email, name, input.signatureId ?? null, input.isDefault]);
      return { ok: true as const, id };
    });
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, error: "You already have this name and address." };
    throw error;
  }
}
export const deleteIdentity = async (db: Queryable, accountId: string, id: string): Promise<boolean> =>
  (await db.query("delete from mail_identities where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length > 0;

/** Who a draft goes out as: the identity's address and name, for `SaveDraftInput.from`. Null when it is not this mailbox's. */
export async function identityFrom(db: Queryable, accountId: string, id: string): Promise<{ email: string; name?: string } | null> {
  const identity = await getIdentity(db, accountId, id);
  return identity && { email: identity.email, ...(identity.name ? { name: identity.name } : {}) };
}
