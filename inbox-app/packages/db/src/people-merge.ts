import { findDuplicates, pairKey, type DuplicateInput } from "@app/core";
import type { Db, Queryable } from "./db";
import { lockSequences, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";
import { getPerson, type Person } from "./people-query";

/** Two entries that are one person: finding them, merging them, and taking them apart again. */

export type DuplicateSuggestion = { a: Person; b: Person; reason: string; sure: boolean };

export async function duplicatePeople(db: Queryable, accountId: string, limit = 50): Promise<{ pairs: DuplicateSuggestion[]; more: number }> {
  const people = await db.query<DuplicateInput>(
    `select c.id, c.name, c.company_id as "companyId", array_agg(a.email) as emails from contacts c join people_addresses a on a.contact_id = c.id where c.mail_account_id = $1 group by c.id order by c.created_at limit 20000`, [accountId]);
  const apart = new Set((await db.query<{ a_id: string; b_id: string }>("select a_id, b_id from people_not_same where mail_account_id = $1", [accountId])).map((row) => pairKey(row.a_id, row.b_id)));
  const found = findDuplicates(people, apart, 500);
  const pairs: DuplicateSuggestion[] = [];
  for (const pair of found.slice(0, limit)) {
    const [a, b] = [await getPerson(db, accountId, pair.a), await getPerson(db, accountId, pair.b)];
    if (a && b) pairs.push({ a, b, reason: pair.reason, sure: pair.sure });
  }
  return { pairs, more: Math.max(0, found.length - limit) };
}

export async function markNotSame(db: Queryable, accountId: string, a: string, b: string): Promise<void> {
  const [first, second] = pairKey(a, b).split("|") as [string, string];
  const rows = await db.query(
    `insert into people_not_same (mail_account_id, a_id, b_id) select $1, $2, $3 where $2 <> $3 and (select count(*) from contacts where mail_account_id = $1 and id in ($2, $3)) = 2
     on conflict (a_id, b_id) do update set mail_account_id = excluded.mail_account_id returning 1`, [accountId, first, second]);
  if (rows.length === 0) throw peopleGone("person");
}

type ContactValues = { name: string | null; name_source: string; company_id: string | null; job_title: string | null; phone: string | null };
type Undo = {
  goneContact: Record<string, any>; addresses: { email: string; is_primary: boolean }[]; tags: string[]; tagsAdded: string[]; values: { field_id: string; value: string }[]; valuesCopied: { field_id: string; value: string }[];
  notes: string[]; leads: string[]; events: string[]; enrollments: string[]; merges: string[]; before: ContactValues; after: ContactValues;
};
/** Which of the two a value is taken from. Default: the one that stays, or the other when that one has none. */
export type MergeChoice = Partial<Record<"name" | "company" | "jobTitle" | "phone", "keep" | "gone">>;

/**
 * Merge `goneId` into `keepId`. Addresses, history, notes, tags, leads and
 * places in sequences move over; the address a sequence writes to does not
 * change. In a sequence both were in, the one further along goes on and the
 * other stops, so nobody gets the same email twice.
 */
export async function mergePeople(db: Db, accountId: string, keepId: string, goneId: string, choice: MergeChoice = {}, userId: string | null = null): Promise<string> {
  if (keepId === goneId) throw new PeopleError("Choose two different people.");
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const both = await tx.query("select * from contacts where mail_account_id = $1 and id in ($2, $3) order by id for update", [accountId, keepId, goneId]);
    const keep = both.find((row) => row.id === keepId);
    const gone = both.find((row) => row.id === goneId);
    if (!keep || !gone) throw peopleGone("person");
    const ids = async (sql: string, params: unknown[]) => (await tx.query<{ id: string }>(sql, params)).map((row) => row.id);

    const twice = await tx.query<{ id: string; contact_id: string; sequence_id: string }>(
      `select e.id, e.contact_id, e.sequence_id from sequence_enrollments e where e.contact_id in ($1, $2) and e.status in ('active', 'drafted', 'held')
         and exists (select 1 from sequence_enrollments x where x.sequence_id = e.sequence_id and x.id <> e.id and x.contact_id in ($1, $2) and x.status in ('active', 'drafted', 'held'))
       order by e.sequence_id, (select count(*) from sequence_sends q where q.enrollment_id = e.id and q.status not in ('dropped', 'not_sent', 'failed')) desc, e.started_at`, [keepId, goneId]);
    const seen = new Set<string>();
    for (const row of twice) {
      if (!seen.has(row.sequence_id)) { seen.add(row.sequence_id); continue; }
      await tx.query("update sequence_enrollments set status = 'stopped', stop_code = 'merged', reason = 'Merged with a person who was already in this sequence', run_at = null, ended_at = now() where id = $1", [row.id]);
      await recordPeopleEvent(tx, { accountId, contactId: row.contact_id, enrollmentId: row.id, kind: "sequence_stopped", text: "Left a sequence: merged with a person who was already in it" });
    }

    const pick = (part: keyof MergeChoice, column: string) => (choice[part] === "gone" || (choice[part] === undefined && (keep[column] === null || keep[column] === "")) ? gone : keep);
    const named = pick("name", "name");
    const before: ContactValues = { name: keep.name, name_source: keep.name_source, company_id: keep.company_id, job_title: keep.job_title, phone: keep.phone };
    const after: ContactValues = { name: named.name, name_source: named.name_source, company_id: pick("company", "company_id").company_id, job_title: pick("jobTitle", "job_title").job_title, phone: pick("phone", "phone").phone };

    const undo: Undo = {
      goneContact: gone, before, after,
      addresses: await tx.query("select email, is_primary from people_addresses where contact_id = $1", [goneId]),
      tags: await ids("select tag_id as id from contact_tags where contact_id = $1", [goneId]),
      tagsAdded: await ids("insert into contact_tags (contact_id, tag_id) select $1, tag_id from contact_tags where contact_id = $2 on conflict do nothing returning tag_id as id", [keepId, goneId]),
      values: await tx.query("select field_id, value from people_field_values where contact_id = $1", [goneId]),
      valuesCopied: await tx.query("insert into people_field_values (field_id, contact_id, value, mail_account_id) select field_id, $1, value, mail_account_id from people_field_values where contact_id = $2 on conflict do nothing returning field_id, value", [keepId, goneId]),
      notes: await ids("update people_notes set contact_id = $1 where contact_id = $2 returning id", [keepId, goneId]),
      leads: await ids("update leads set contact_id = $1 where contact_id = $2 returning id", [keepId, goneId]),
      events: (await ids("update people_events set contact_id = $1 where contact_id = $2 returning id", [keepId, goneId])).map(String),
      enrollments: await ids("update sequence_enrollments set contact_id = $1 where contact_id = $2 returning id", [keepId, goneId]),
      merges: await ids("update people_merges set kept_id = $1 where kept_id = $2 returning id", [keepId, goneId]),
    };
    await tx.query("update people_addresses set contact_id = $1, is_primary = false where contact_id = $2", [keepId, goneId]);
    await tx.query("update people_import_rows set contact_id = $1 where contact_id = $2", [keepId, goneId]);
    await tx.query("update contacts set name = $2, name_source = $3, company_id = $4, job_title = $5, phone = $6, updated_at = now() where id = $1", [keepId, after.name, after.name_source, after.company_id, after.job_title, after.phone]);
    await tx.query("delete from contacts where id = $1", [goneId]);

    const label = (row: any, address: string | undefined) => row.name ?? address ?? "a person without a name";
    const [main] = await tx.query("select email from people_addresses where contact_id = $1 and is_primary", [keepId]);
    const id = newId("mg");
    await tx.query("insert into people_merges (id, mail_account_id, kept_id, kept_name, gone_name, undo) values ($1, $2, $3, $4, $5, $6)", [id, accountId, keepId, label(keep, main?.email), label(gone, undo.addresses[0]?.email), JSON.stringify(undo)]);
    await recordPeopleEvent(tx, { accountId, contactId: keepId, kind: "merged", text: `Merged with ${label(gone, undefined)} (${undo.addresses.map((address) => address.email).join(", ")})`, detail: { mergeId: id }, userId });
    return id;
  });
}

/**
 * Take a merge apart. What the user changed since stays as it is: only
 * addresses still with the person go back, and a value is put back only when
 * nobody touched it. A sequence that stopped because of the merge stays stopped.
 */
export async function undoMerge(db: Db, accountId: string, mergeId: string, userId: string | null = null): Promise<{ contactId: string }> {
  return db.tx(async (tx) => {
    await lockSequences(tx, accountId);
    const [merge] = await tx.query<{ kept_id: string; gone_name: string; undo: Undo; undone_at: Date | null }>("select * from people_merges where id = $1 and mail_account_id = $2 for update", [mergeId, accountId]);
    if (!merge) throw peopleGone("merge");
    if (merge.undone_at) throw new PeopleError("This merge was already undone.", 409);
    const { undo, kept_id: keepId } = merge;
    const gone = undo.goneContact;
    const [keep] = await tx.query<ContactValues>("select * from contacts where id = $1 for update", [keepId]);
    const held = await tx.query<{ email: string }>("select email from people_addresses where contact_id = $1 for update", [keepId]);
    const mine = undo.addresses.filter((address) => held.some((row) => row.email === address.email));
    if (mine.length === 0) throw new PeopleError("Their addresses have been changed or given to somebody else since, so this merge cannot be undone.", 409);
    if (mine.length === held.length) throw new PeopleError("The person who stayed has no other address any more, so this merge cannot be undone.", 409);

    const [company] = gone.company_id ? await tx.query("select 1 from companies where id = $1", [gone.company_id]) : [];
    await tx.query(
      "insert into contacts (id, mail_account_id, name, name_source, company_id, job_title, phone, source, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [gone.id, accountId, gone.name, gone.name_source, company ? gone.company_id : null, gone.job_title, gone.phone, gone.source, gone.created_at]);
    const primary = (mine.find((address) => address.is_primary) ?? mine[0]!).email;
    await tx.query("update people_addresses set contact_id = $1, is_primary = (email = $3) where contact_id = $2 and email = any($4)", [gone.id, keepId, primary, mine.map((address) => address.email)]);
    await tx.query("update people_addresses set is_primary = true where contact_id = $1 and email = (select min(email) from people_addresses where contact_id = $1) and not exists (select 1 from people_addresses where contact_id = $1 and is_primary)", [keepId]);

    const back = (table: string, list: string[], column = "contact_id") => tx.query(`update ${table} set ${column} = $1 where ${column} = $2 and id::text = any($3)`, [gone.id, keepId, list]);
    await back("people_notes", undo.notes);
    await back("leads", undo.leads);
    await back("people_events", undo.events);
    await back("sequence_enrollments", undo.enrollments);
    await back("people_merges", undo.merges, "kept_id");
    await tx.query("insert into contact_tags (contact_id, tag_id) select $1, id from people_tags where id = any($2)", [gone.id, undo.tags]);
    await tx.query("delete from contact_tags where contact_id = $1 and tag_id = any($2)", [keepId, undo.tagsAdded]);
    for (const { field_id, value } of undo.values) await tx.query("insert into people_field_values (field_id, contact_id, value, mail_account_id) select id, $2, $3, mail_account_id from people_fields where id = $1", [field_id, gone.id, value]);
    for (const { field_id, value } of undo.valuesCopied) await tx.query("delete from people_field_values where field_id = $1 and contact_id = $2 and value = $3", [field_id, keepId, value]);

    const restored = Object.fromEntries((["name", "company_id", "job_title", "phone"] as const).map((column) => [column, keep![column] === undo.after[column] ? undo.before[column] : keep![column]]));
    await tx.query("update contacts set name = $2, name_source = $3, company_id = (select id from companies where id = $4), job_title = $5, phone = $6, updated_at = now() where id = $1",
      [keepId, restored.name, keep!.name === undo.after.name ? undo.before.name_source : keep!.name_source, restored.company_id, restored.job_title, restored.phone]);
    await tx.query("update people_merges set undone_at = now() where id = $1", [mergeId]);
    await markNotSame(tx, accountId, keepId, gone.id); // the user has just said so: do not suggest it again
    for (const contactId of [keepId, gone.id]) await recordPeopleEvent(tx, { accountId, contactId, kind: "merge_undone", text: "A merge was undone", userId });
    return { contactId: gone.id };
  });
}

export type MergeRecord = { id: string; keptId: string; keptName: string; goneName: string; at: Date; undoneAt: Date | null };
export async function listMerges(db: Queryable, accountId: string, limit = 50): Promise<MergeRecord[]> {
  const rows = await db.query("select id, kept_id, kept_name, gone_name, created_at, undone_at from people_merges where mail_account_id = $1 order by created_at desc limit $2", [accountId, limit]);
  return rows.map((row) => ({ id: row.id, keptId: row.kept_id, keptName: row.kept_name, goneName: row.gone_name, at: row.created_at, undoneAt: row.undone_at }));
}
