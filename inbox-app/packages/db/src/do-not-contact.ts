import { doNotContactKeys, readDoNotContact } from "@app/core";
import type { Db, Queryable } from "./db";
import { lockSequences, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";

/** Addresses and domains no sequence and no lead rule may write to. */

export type DoNotContactSource = "user" | "bounce" | "unsubscribe" | "import";
export type DoNotContactEntry = { id: string; value: string; kind: "address" | "domain"; source: DoNotContactSource; note: string | null; messageId: string | null; createdAt: Date; contactId: string | null; contactName: string | null };
export const MAX_DO_NOT_CONTACT_AT_ONCE = 2000;

export async function listDoNotContact(db: Queryable, accountId: string, opts: { q?: string; source?: string; page?: number; pageSize?: number } = {}): Promise<{ entries: DoNotContactEntry[]; total: number }> {
  const size = opts.pageSize ?? 50;
  const rows = await db.query(
    `select d.*, c.id as contact_id, c.name as contact_name, count(*) over ()::int as total from do_not_contact d
     left join people_addresses a on a.mail_account_id = d.mail_account_id and a.email = d.value left join contacts c on c.id = a.contact_id
     where d.mail_account_id = $1 and ($2::text is null or d.value ilike $2) and ($3::text is null or d.source = $3) order by d.created_at desc, d.value limit $4 offset $5`,
    [accountId, opts.q?.trim() ? `%${opts.q.trim().slice(0, 200).replace(/[\\%_]/g, "\\$&")}%` : null, opts.source ?? null, size, (Math.max(1, opts.page ?? 1) - 1) * size]);
  return {
    total: rows[0]?.total ?? 0,
    entries: rows.map((row) => ({ id: row.id, value: row.value, kind: row.kind, source: row.source, note: row.note, messageId: row.message_id, createdAt: row.created_at, contactId: row.contact_id, contactName: row.contact_name })),
  };
}

/** The entry that covers one of these addresses, or null. Call it inside the transaction that decides about a send. */
export async function doNotContactMatch(tx: Queryable, accountId: string, emails: string[]): Promise<{ value: string; kind: string; source: DoNotContactSource } | null> {
  const [row] = await tx.query("select value, kind, source from do_not_contact where mail_account_id = $1 and value = any($2) order by kind limit 1", [accountId, [...new Set(emails.flatMap(doNotContactKeys))]]);
  return row ?? null;
}

/**
 * Add entries and stop every sequence they cover, in the caller's transaction,
 * which must hold `lockSequences`. An entry already there keeps its first reason.
 */
export async function blockContacts(tx: Queryable, accountId: string, values: { kind: "address" | "domain"; value: string }[], why: { source: DoNotContactSource; note?: string | null; messageId?: string | null }): Promise<{ added: number; stopped: number }> {
  let added = 0;
  let stopped = 0;
  for (const { kind, value } of values) {
    const rows = await tx.query("insert into do_not_contact (id, mail_account_id, value, kind, source, note, message_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict (mail_account_id, value) do nothing returning id",
      [newId("dn"), accountId, value, kind, why.source, why.note?.slice(0, 300) || null, why.messageId ?? null]);
    added += rows.length;
    const covers = kind === "address" ? "a.email = $2 or regexp_replace(a.email, '\\+[^@]*@', '@') = $2" : "split_part(a.email, '@', 2) = $2 or split_part(a.email, '@', 2) like '%.' || $2";
    const code = why.source === "bounce" || why.source === "unsubscribe" ? why.source : "do_not_contact";
    const reason = { bounce: "An email to them came back", unsubscribe: "They asked not to be written to", user: "They are on the do-not-contact list", import: "They are on the do-not-contact list" }[why.source];
    const ended = await tx.query<{ id: string; contact_id: string; lead_id: string | null }>(
      `update sequence_enrollments e set status = 'stopped', stop_code = $3, reason = $4, run_at = null, ended_at = now() where e.mail_account_id = $1 and e.status in ('active', 'drafted', 'held')
         and exists (select 1 from (select email, contact_id from people_addresses where mail_account_id = $1 union all select e.email, e.contact_id) a where a.contact_id = e.contact_id and (${covers})) returning id, contact_id, lead_id`,
      [accountId, value, code, reason]);
    for (const row of ended) await recordPeopleEvent(tx, { accountId, contactId: row.contact_id, leadId: row.lead_id, enrollmentId: row.id, kind: "sequence_stopped", text: `Left the sequence: ${reason[0]!.toLowerCase()}${reason.slice(1)}` });
    stopped += ended.length;
  }
  return { added, stopped };
}

export async function addDoNotContact(db: Db, accountId: string, entries: string[], input: { note?: string | null } = {}): Promise<{ added: number; stopped: number; already: number; notUnderstood: string[] }> {
  const wanted = [...new Set(entries.map((entry) => entry.trim()).filter(Boolean))];
  if (wanted.length === 0) throw new PeopleError("Enter at least one address or domain.", 400, "entries");
  if (wanted.length > MAX_DO_NOT_CONTACT_AT_ONCE) throw new PeopleError(`Add up to ${MAX_DO_NOT_CONTACT_AT_ONCE.toLocaleString("en")} at a time.`, 400, "entries");
  const read = wanted.map((entry) => ({ entry, value: readDoNotContact(entry) }));
  const good = [...new Map(read.flatMap(({ value }) => (value ? [[value.value, value] as const] : []))).values()];
  const result = good.length === 0 ? { added: 0, stopped: 0 } : await db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    return blockContacts(tx, accountId, good, { source: wanted.length > 20 ? "import" : "user", note: input.note });
  });
  return { ...result, already: good.length - result.added, notUnderstood: read.filter(({ value }) => !value).map(({ entry }) => entry.slice(0, 80)).slice(0, 20) };
}

/** Take an entry off. Sequences it stopped stay stopped. */
export async function removeDoNotContact(db: Queryable, accountId: string, id: string): Promise<void> {
  if ((await db.query("delete from do_not_contact where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length === 0) throw peopleGone("entry");
}
