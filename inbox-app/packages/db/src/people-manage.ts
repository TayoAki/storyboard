import { cleanFieldValue, cleanName, cleanPeopleFilter, FIELD_TYPES, PEOPLE_LIMITS, type FieldOwner, type FieldType, type PeopleField, type PeopleFilter } from "@app/core";
import type { Db, Queryable } from "./db";
import { isDuplicate, newId, peopleGone, PeopleError } from "./people";
import { listPeople } from "./people-query";

/** Tags, the user's own fields, notes and saved segments. */

const OWNER_TABLE: Record<FieldOwner, { table: string; column: string; word: string }> = {
  contact: { table: "contacts", column: "contact_id", word: "person" }, company: { table: "companies", column: "company_id", word: "company" }, lead: { table: "leads", column: "lead_id", word: "lead" },
};
export type RecordRef = { type: FieldOwner; id: string };
async function mustOwn(db: Queryable, accountId: string, ref: RecordRef) {
  const { table, word } = OWNER_TABLE[ref.type];
  if ((await db.query(`select 1 from ${table} where id = $1 and mail_account_id = $2`, [ref.id, accountId])).length === 0) throw peopleGone(word);
}
const refused = (error: unknown, message: string, field: string) => { throw isDuplicate(error) ? new PeopleError(message, 409, field) : error; };

// ---- tags -------------------------------------------------------------------

export const TAG_TONES = ["neutral", "info", "good", "warn", "bad", "accent"] as const;
export type TagWithCount = { id: string; name: string; tone: string; people: number };
export const listPeopleTags = (db: Queryable, accountId: string) =>
  db.query<TagWithCount>("select t.id, t.name, t.tone, count(x.contact_id)::int as people from people_tags t left join contact_tags x on x.tag_id = t.id where t.mail_account_id = $1 group by t.id order by lower(t.name)", [accountId]);

const tagName = (value: string) => {
  const name = cleanName(value, PEOPLE_LIMITS.tag)?.replace(/,/g, " ").trim();
  if (!name) throw new PeopleError("Give the tag a name.", 400, "name");
  return name;
};
export async function createPeopleTag(db: Queryable, accountId: string, input: { name: string; tone?: string }): Promise<string> {
  const [count] = await db.query<{ n: number }>("select count(*)::int as n from people_tags where mail_account_id = $1", [accountId]);
  if (count!.n >= PEOPLE_LIMITS.tags) throw new PeopleError(`You can have up to ${PEOPLE_LIMITS.tags} tags.`, 409);
  const id = newId("tg");
  await db.query("insert into people_tags (id, mail_account_id, name, tone) values ($1, $2, $3, $4)", [id, accountId, tagName(input.name), input.tone ?? "neutral"]).catch((error) => refused(error, "You already have a tag with this name.", "name"));
  return id;
}
export async function updatePeopleTag(db: Queryable, accountId: string, id: string, input: { name: string; tone: string }): Promise<void> {
  const rows = await db.query("update people_tags set name = $3, tone = $4 where id = $1 and mail_account_id = $2 returning id", [id, accountId, tagName(input.name), input.tone]).catch((error) => refused(error, "You already have a tag with this name.", "name"));
  if (!rows?.length) throw peopleGone("tag");
}
export async function deletePeopleTag(db: Queryable, accountId: string, id: string): Promise<void> {
  if ((await db.query("delete from people_tags where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length === 0) throw peopleGone("tag");
}
/** Put a tag on people, or take it off. Only the account's own people and tags are touched. */
export async function tagPeople(db: Queryable, accountId: string, contactIds: string[], tagId: string, on: boolean): Promise<number> {
  if ((await db.query("select 1 from people_tags where id = $1 and mail_account_id = $2", [tagId, accountId])).length === 0) throw peopleGone("tag");
  const rows = on
    ? await db.query("insert into contact_tags (contact_id, tag_id) select id, $3 from contacts where mail_account_id = $1 and id = any($2) on conflict do nothing returning 1", [accountId, contactIds, tagId])
    : await db.query("delete from contact_tags where tag_id = $3 and contact_id in (select id from contacts where mail_account_id = $1 and id = any($2)) returning 1", [accountId, contactIds, tagId]);
  return rows.length;
}

// ---- the user's own fields --------------------------------------------------

const toField = (row: any): PeopleField => ({ id: row.id, appliesTo: row.applies_to, name: row.name, type: row.type, options: row.options });
export async function listPeopleFields(db: Queryable, accountId: string, appliesTo?: FieldOwner): Promise<(PeopleField & { used: number })[]> {
  const rows = await db.query("select f.*, (select count(*)::int from people_field_values v where v.field_id = f.id) as used from people_fields f where f.mail_account_id = $1 and ($2::text is null or f.applies_to = $2) order by f.applies_to, f.position, f.created_at", [accountId, appliesTo ?? null]);
  return rows.map((row) => ({ ...toField(row), used: row.used }));
}

export type FieldInput = { name: string; appliesTo: FieldOwner; type: FieldType; options?: string[] };
function cleanField(input: Omit<FieldInput, "appliesTo">) {
  const name = cleanName(input.name, 60);
  if (!name) throw new PeopleError("Give the field a name.", 400, "name");
  const options = input.type === "choice" ? [...new Map((input.options ?? []).map((option) => cleanName(option, 80)).filter((option) => option !== null).map((option) => [option.toLowerCase(), option])).values()] : [];
  if (input.type === "choice" && options.length < 2) throw new PeopleError("A choice needs at least two options.", 400, "options");
  if (options.length > PEOPLE_LIMITS.options) throw new PeopleError(`A choice can have up to ${PEOPLE_LIMITS.options} options.`, 400, "options");
  return { name, options };
}
export async function createPeopleField(db: Queryable, accountId: string, input: FieldInput): Promise<string> {
  if (!FIELD_TYPES.includes(input.type)) throw new PeopleError("Choose what the field holds.", 400, "type");
  const { name, options } = cleanField(input);
  if ((await listPeopleFields(db, accountId)).length >= PEOPLE_LIMITS.fields) throw new PeopleError(`You can have up to ${PEOPLE_LIMITS.fields} fields.`, 409);
  const id = newId("fd");
  await db.query("insert into people_fields (id, mail_account_id, applies_to, name, type, options, position) values ($1, $2, $3, $4, $5, $6, (select coalesce(max(position), 0) + 1 from people_fields where mail_account_id = $2 and applies_to = $3))",
    [id, accountId, input.appliesTo, name, input.type, options]).catch((error) => refused(error, "There is already a field with this name.", "name"));
  return id;
}
/** Rename a field or change its options. What it holds cannot change: the values stored would no longer fit. */
export async function updatePeopleField(db: Queryable, accountId: string, id: string, input: { name: string; options?: string[] }): Promise<void> {
  const [row] = await db.query("select * from people_fields where id = $1 and mail_account_id = $2", [id, accountId]);
  if (!row) throw peopleGone("field");
  const { name, options } = cleanField({ name: input.name, type: row.type, options: input.options ?? row.options });
  if (row.type === "choice") {
    const [used] = await db.query<{ value: string }>("select value from people_field_values where field_id = $1 and not lower(value) = any($2) limit 1", [id, options.map((option) => option.toLowerCase())]);
    if (used) throw new PeopleError(`“${used.value}” is in use, so it cannot be taken out.`, 409, "options");
  }
  await db.query("update people_fields set name = $2, options = $3 where id = $1", [id, name, options]).catch((error) => refused(error, "There is already a field with this name.", "name"));
}
export async function deletePeopleField(db: Queryable, accountId: string, id: string): Promise<void> {
  if ((await db.query("delete from people_fields where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length === 0) throw peopleGone("field");
}

export type FieldWithValue = PeopleField & { value: string | null };
export async function fieldValues(db: Queryable, accountId: string, ref: RecordRef): Promise<FieldWithValue[]> {
  const rows = await db.query(`select f.*, v.value from people_fields f left join people_field_values v on v.field_id = f.id and v.${OWNER_TABLE[ref.type].column} = $3 where f.mail_account_id = $1 and f.applies_to = $2 order by f.position, f.created_at`, [accountId, ref.type, ref.id]);
  return rows.map((row) => ({ ...toField(row), value: row.value }));
}
/** Set some of a record's own fields. An empty value clears the field; one that does not fit refuses the whole call. */
export async function setFieldValues(tx: Queryable, accountId: string, ref: RecordRef, values: Record<string, unknown>): Promise<void> {
  await mustOwn(tx, accountId, ref);
  const column = OWNER_TABLE[ref.type].column;
  const fields = await listPeopleFields(tx, accountId, ref.type);
  for (const [fieldId, raw] of Object.entries(values)) {
    const field = fields.find((entry) => entry.id === fieldId);
    if (!field) throw new PeopleError("One of these fields no longer exists. Reload the page.", 409);
    const clean = cleanFieldValue(field, raw);
    if (!clean.ok) throw new PeopleError(clean.error, 400, `field:${fieldId}`);
    if (clean.value === null) await tx.query(`delete from people_field_values where field_id = $1 and ${column} = $2`, [fieldId, ref.id]);
    else await tx.query(`insert into people_field_values (field_id, ${column}, value, mail_account_id) values ($1, $2, $3, $4) on conflict (field_id, coalesce(contact_id, company_id, lead_id)) do update set value = excluded.value`, [fieldId, ref.id, clean.value, accountId]);
  }
}

// ---- notes ------------------------------------------------------------------

export type PeopleNote = { id: string; body: string; author: string | null; createdAt: Date; updatedAt: Date };
export async function listPeopleNotes(db: Queryable, accountId: string, ref: RecordRef, limit = 100): Promise<PeopleNote[]> {
  const rows = await db.query(`select n.*, coalesce(u.name, u.email) as author from people_notes n left join users u on u.id = n.author_user_id where n.mail_account_id = $1 and n.${OWNER_TABLE[ref.type].column} = $2 order by n.created_at desc limit $3`, [accountId, ref.id, limit]);
  return rows.map((row) => ({ id: row.id, body: row.body, author: row.author, createdAt: row.created_at, updatedAt: row.updated_at }));
}
const noteBody = (body: string) => {
  const text = body.trim();
  if (!text) throw new PeopleError("Write the note first.", 400, "body");
  if (text.length > PEOPLE_LIMITS.note) throw new PeopleError(`Keep a note under ${PEOPLE_LIMITS.note.toLocaleString("en")} characters.`, 400, "body");
  return text;
};
export async function addPeopleNote(db: Queryable, accountId: string, ref: RecordRef, body: string, userId: string | null): Promise<string> {
  const text = noteBody(body);
  await mustOwn(db, accountId, ref);
  const id = newId("nt");
  await db.query(`insert into people_notes (id, mail_account_id, ${OWNER_TABLE[ref.type].column}, body, author_user_id) values ($1, $2, $3, $4, $5)`, [id, accountId, ref.id, text, userId]);
  return id;
}
export async function editPeopleNote(db: Queryable, accountId: string, id: string, body: string): Promise<void> {
  if ((await db.query("update people_notes set body = $3, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [id, accountId, noteBody(body)])).length === 0) throw peopleGone("note");
}
export async function deletePeopleNote(db: Queryable, accountId: string, id: string): Promise<void> {
  if ((await db.query("delete from people_notes where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length === 0) throw peopleGone("note");
}

// ---- segments ---------------------------------------------------------------

export type PeopleSegment = { id: string; name: string; filter: PeopleFilter; createdAt: Date; updatedAt: Date };
const toSegment = (row: any): PeopleSegment => ({ id: row.id, name: row.name, filter: cleanPeopleFilter(row.filter), createdAt: row.created_at, updatedAt: row.updated_at });
export async function listPeopleSegments(db: Queryable, accountId: string): Promise<(PeopleSegment & { people: number })[]> {
  const segments = (await db.query("select * from people_segments where mail_account_id = $1 order by lower(name)", [accountId])).map(toSegment);
  return Promise.all(segments.map(async (segment) => ({ ...segment, people: (await listPeople(db, accountId, segment.filter, { pageSize: 1 })).total })));
}
export async function getPeopleSegment(db: Queryable, accountId: string, id: string): Promise<PeopleSegment | null> {
  const [row] = await db.query("select * from people_segments where id = $1 and mail_account_id = $2", [id, accountId]);
  return row ? toSegment(row) : null;
}
/** Save a segment: a new one, or with `id` a change to one. */
export async function savePeopleSegment(db: Db, accountId: string, input: { id?: string; name: string; filter: unknown }): Promise<string> {
  const name = cleanName(input.name, 80);
  if (!name) throw new PeopleError("Give the segment a name.", 400, "name");
  const filter = JSON.stringify(cleanPeopleFilter(input.filter));
  if (filter === "{}") throw new PeopleError("Choose at least one condition.", 400, "filter");
  if (input.id) {
    const rows = await db.query("update people_segments set name = $3, filter = $4, updated_at = now() where id = $1 and mail_account_id = $2 returning id", [input.id, accountId, name, filter]).catch((error) => refused(error, "You already have a segment with this name.", "name"));
    if (!rows?.length) throw peopleGone("segment");
    return input.id;
  }
  const [count] = await db.query<{ n: number }>("select count(*)::int as n from people_segments where mail_account_id = $1", [accountId]);
  if (count!.n >= PEOPLE_LIMITS.segments) throw new PeopleError(`You can save up to ${PEOPLE_LIMITS.segments} segments.`, 409);
  const id = newId("sg");
  await db.query("insert into people_segments (id, mail_account_id, name, filter) values ($1, $2, $3, $4)", [id, accountId, name, filter]).catch((error) => refused(error, "You already have a segment with this name.", "name"));
  return id;
}
export async function deletePeopleSegment(db: Queryable, accountId: string, id: string): Promise<void> {
  if ((await db.query("delete from people_segments where id = $1 and mail_account_id = $2 returning id", [id, accountId])).length === 0) throw peopleGone("segment");
}
