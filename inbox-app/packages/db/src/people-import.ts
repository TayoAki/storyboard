import { cleanFieldValue, cleanName, isValidEmail, parseCsv, PEOPLE_LIMITS, toCsv, type PeopleField, type PeopleFilter } from "@app/core";
import type { Db, Queryable } from "./db";
import { companyByName, ensureContact, newId, peopleGone, PeopleError, recordPeopleEvent } from "./people";
import { addPeopleNote, listPeopleFields, setFieldValues } from "./people-manage";
import { listPeople } from "./people-query";

/** People from and to CSV files. The file is untrusted: every value is checked, and nothing in it can send or select anything. */

export type ImportInput = { filename: string; csv: string; /** What each column is: a name from IMPORT_TARGETS, "field:<id>", or "" to leave it out. */ mapping: string[]; /** For people already known: fill what is empty, or replace. */ existing: "fill" | "replace" | "skip" };
type Row = { line: number; email: string; name: string | null; company: string | null; jobTitle: string | null; phone: string | null; tags: string[]; note: string | null; fields: Record<string, string>; problem: string | null; warnings: string[] };

function readRows(input: ImportInput, fields: PeopleField[]): Row[] {
  const table = parseCsv(input.csv);
  if (!table.ok) throw new PeopleError(table.error, 400, "file");
  const { mapping } = input;
  if (mapping.length !== table.header.length) throw new PeopleError("The columns do not fit the file. Choose the file again.", 400, "mapping");
  if (!mapping.includes("email")) throw new PeopleError("Say which column holds the email address.", 400, "mapping");
  const chosen = mapping.filter(Boolean);
  if (new Set(chosen).size !== chosen.length) throw new PeopleError("Two columns are set to the same thing.", 400, "mapping");
  const seen = new Map<string, number>();
  return table.rows.map((cells, index) => {
    const value = (target: string) => { const at = mapping.indexOf(target); return at < 0 ? "" : cells[at]!; };
    const line = table.lines[index]!;
    const email = value("email").toLowerCase().replace(/^mailto:/, "").replace(/^<|>$/g, "");
    const row: Row = {
      line, email, name: cleanName(value("name")) ?? cleanName([value("first_name"), value("last_name")].filter(Boolean).join(" ")), company: cleanName(value("company")), jobTitle: cleanName(value("job_title")), phone: cleanName(value("phone"), PEOPLE_LIMITS.phone),
      tags: [...new Set(value("tags").split(/[,;|]/).map((tag) => cleanName(tag, PEOPLE_LIMITS.tag)).filter((tag): tag is string => tag !== null))].slice(0, 10), note: value("note").slice(0, PEOPLE_LIMITS.note) || null, fields: {}, problem: null, warnings: [],
    };
    if (!email) row.problem = "No email address";
    else if (!isValidEmail(email)) row.problem = "Not an email address";
    else if (seen.has(email)) row.problem = `The same address as line ${seen.get(email)}`;
    else seen.set(email, line);
    for (const target of mapping.filter((entry) => entry.startsWith("field:"))) {
      const field = fields.find((entry) => `field:${entry.id}` === target);
      if (!field) throw new PeopleError("One of the fields no longer exists. Reload the page.", 409, "mapping");
      const clean = cleanFieldValue(field, value(target));
      if (!clean.ok) row.warnings.push(`${clean.error} It was left out.`);
      else if (clean.value !== null) row.fields[field.id] = clean.value;
    }
    return row;
  });
}

export type ImportCheck = { rows: number; fresh: number; known: number; unusable: { line: number; email: string; problem: string }[]; warnings: { line: number; text: string }[] };
/** What an import would do, without doing it. */
export async function checkPeopleImport(db: Queryable, accountId: string, input: ImportInput): Promise<ImportCheck> {
  const rows = readRows(input, await listPeopleFields(db, accountId, "contact"));
  const good = rows.filter((row) => !row.problem);
  const [known] = await db.query<{ n: number }>("select count(*)::int as n from people_addresses where mail_account_id = $1 and contact_id is not null and email = any($2)", [accountId, good.map((row) => row.email)]);
  return {
    rows: rows.length, known: known!.n, fresh: good.length - known!.n, unusable: rows.filter((row) => row.problem).map((row) => ({ line: row.line, email: row.email.slice(0, 80), problem: row.problem! })).slice(0, 100),
    warnings: rows.flatMap((row) => row.warnings.map((text) => ({ line: row.line, text }))).slice(0, 100),
  };
}

/** Bring the people of a file in, all in one transaction. Every line's outcome is kept. */
export async function importPeople(db: Db, accountId: string, input: ImportInput, userId: string | null = null): Promise<string> {
  const rows = readRows(input, await listPeopleFields(db, accountId, "contact"));
  if (rows.every((row) => row.problem)) throw new PeopleError("No line of this file has a usable email address.", 400, "file");
  const filename = cleanName(input.filename, 120) ?? "people.csv";
  return db.tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`people-import:${accountId}`]);
    const id = newId("im");
    await tx.query("insert into people_imports (id, mail_account_id, filename, mapping) values ($1, $2, $3, $4)", [id, accountId, filename, JSON.stringify(input.mapping)]);
    const tags = new Map((await tx.query<{ id: string; name: string }>("select id, name from people_tags where mail_account_id = $1", [accountId])).map((tag) => [tag.name.toLowerCase(), tag.id]));
    const counts = { created: 0, updated: 0, skipped: 0 };
    for (const row of rows) {
      const settle = (outcome: "created" | "updated" | "skipped", note: string | null, contactId: string | null) => {
        counts[outcome]++;
        return tx.query("insert into people_import_rows (import_id, line, email, name, outcome, note, contact_id) values ($1, $2, $3, $4, $5, $6, $7)", [id, row.line, row.email.slice(0, 254) || null, row.name, outcome, note?.slice(0, 500) || null, contactId]);
      };
      if (row.problem) { await settle("skipped", row.problem, null); continue; }
      const { id: contactId, made } = await ensureContact(tx, accountId, { email: row.email, name: row.name, nameByUser: true, companyName: row.company, source: "import", jobTitle: row.jobTitle, phone: row.phone });
      if (!made && input.existing === "skip") { await settle("skipped", "Already in your people", contactId); continue; }
      const over = made || input.existing === "replace";
      // Someone new got theirs above. For the others a company is only made when it is going to be used.
      const [had] = made || !row.company ? [] : await tx.query<{ company_id: string | null }>("select company_id from contacts where id = $1", [contactId]);
      const company = had && row.company && (over || !had.company_id) ? await companyByName(tx, accountId, row.company, "import", row.email) : null;
      await tx.query(
        `update contacts set name = case when $2::text is not null and ($6 or name is null) then $2 else name end, name_source = case when $2::text is not null and ($6 or name is null) then 'user' else name_source end,
           company_id = case when $3::text is not null and ($6 or company_id is null) then $3 else company_id end, job_title = case when $4::text is not null and ($6 or job_title is null) then $4 else job_title end,
           phone = case when $5::text is not null and ($6 or phone is null) then $5 else phone end where id = $1`,
        [contactId, row.name, company, row.jobTitle, row.phone, over]);
      for (const name of row.tags) {
        let tagId = tags.get(name.toLowerCase());
        if (!tagId) {
          if (tags.size >= PEOPLE_LIMITS.tags) { row.warnings.push(`The tag “${name}” was left out: there are already ${PEOPLE_LIMITS.tags} tags.`); continue; }
          tagId = newId("tg");
          await tx.query("insert into people_tags (id, mail_account_id, name) values ($1, $2, $3)", [tagId, accountId, name]);
          tags.set(name.toLowerCase(), tagId);
        }
        await tx.query("insert into contact_tags (contact_id, tag_id) values ($1, $2) on conflict do nothing", [contactId, tagId]);
      }
      if (Object.keys(row.fields).length > 0) {
        const taken = over ? new Set<string>() : new Set((await tx.query<{ field_id: string }>("select field_id from people_field_values where contact_id = $1", [contactId])).map((value) => value.field_id));
        await setFieldValues(tx, accountId, { type: "contact", id: contactId }, Object.fromEntries(Object.entries(row.fields).filter(([field]) => !taken.has(field))));
      }
      if (row.note) await addPeopleNote(tx, accountId, { type: "contact", id: contactId }, row.note, userId);
      if (made) await recordPeopleEvent(tx, { accountId, contactId, kind: "contact_added", text: `Added by the import of ${filename}`, detail: { importId: id }, userId });
      await settle(made ? "created" : "updated", row.warnings.join(" "), contactId);
    }
    await tx.query("update people_imports set created = $2, updated = $3, skipped = $4 where id = $1", [id, counts.created, counts.updated, counts.skipped]);
    return id;
  });
}

export type PeopleImport = { id: string; filename: string; status: "done" | "undone"; created: number; updated: number; skipped: number; createdAt: Date; undoneAt: Date | null };
const toImport = (row: any): PeopleImport => ({ id: row.id, filename: row.filename, status: row.status, created: row.created, updated: row.updated, skipped: row.skipped, createdAt: row.created_at, undoneAt: row.undone_at });
export const listPeopleImports = async (db: Queryable, accountId: string, limit = 30) => (await db.query("select * from people_imports where mail_account_id = $1 order by created_at desc limit $2", [accountId, limit])).map(toImport);

export type ImportRow = { line: number; email: string | null; name: string | null; outcome: string; note: string | null; contactId: string | null };
export async function getPeopleImport(db: Queryable, accountId: string, id: string, opts: { outcome?: string; page?: number; pageSize?: number } = {}): Promise<{ info: PeopleImport; rows: ImportRow[]; total: number } | null> {
  const [row] = await db.query("select * from people_imports where id = $1 and mail_account_id = $2", [id, accountId]);
  if (!row) return null;
  const size = opts.pageSize ?? 50;
  const rows = await db.query("select *, count(*) over ()::int as total from people_import_rows where import_id = $1 and ($2::text is null or outcome = $2) order by line limit $3 offset $4", [id, opts.outcome ?? null, size, (Math.max(1, opts.page ?? 1) - 1) * size]);
  return { info: toImport(row), total: rows[0]?.total ?? 0, rows: rows.map((entry) => ({ line: entry.line, email: entry.email, name: entry.name, outcome: entry.outcome, note: entry.note, contactId: entry.contact_id })) };
}

/** Take out the people an import made, except those that became more than an import since. Changes to people who were there before stay. */
export async function undoPeopleImport(db: Db, accountId: string, id: string): Promise<{ removed: number; kept: number }> {
  return db.tx(async (tx) => {
    const [row] = await tx.query("update people_imports set status = 'undone', undone_at = now() where id = $1 and mail_account_id = $2 and status = 'done' returning id", [id, accountId]);
    if (!row) throw (await tx.query("select 1 from people_imports where id = $1 and mail_account_id = $2", [id, accountId])).length ? new PeopleError("This import was already undone.", 409) : peopleGone("import");
    const gone = (await tx.query<{ id: string }>(
      `select c.id from contacts c join people_import_rows r on r.contact_id = c.id where r.import_id = $1 and r.outcome = 'created' and c.source = 'import' and c.updated_at = c.created_at
         and not exists (select 1 from people_addresses a where a.contact_id = c.id and a.emails_in + a.emails_out > 0) and not exists (select 1 from leads l where l.contact_id = c.id)
         and not exists (select 1 from sequence_enrollments e where e.contact_id = c.id) and not exists (select 1 from people_notes n where n.contact_id = c.id and n.created_at > c.created_at) for update of c`, [id])).map((entry) => entry.id);
    await tx.query("update people_import_rows set outcome = case when contact_id = any($2) then 'undone' else 'kept' end where import_id = $1 and outcome = 'created'", [id, gone]);
    await tx.query("update people_addresses set contact_id = null, is_primary = false where contact_id = any($1)", [gone]);
    await tx.query("delete from contacts where id = any($1)", [gone]);
    const [kept] = await tx.query<{ n: number }>("select count(*)::int as n from people_import_rows where import_id = $1 and outcome = 'kept'", [id]);
    return { removed: gone.length, kept: kept!.n };
  });
}

/** The people a filter finds, as CSV with the headings an import understands. Cells that a spreadsheet would run as a formula are made harmless. */
export async function exportPeople(db: Queryable, accountId: string, filter: PeopleFilter, ids?: string[]): Promise<string> {
  const { people } = await listPeople(db, accountId, filter, { sort: "name", pageSize: 10_000 });
  const chosen = ids ? people.filter((person) => ids.includes(person.id)) : people;
  const fields = await listPeopleFields(db, accountId, "contact");
  const values = new Map((await db.query("select v.contact_id, v.field_id, v.value from people_field_values v join people_fields f on f.id = v.field_id where f.mail_account_id = $1 and v.contact_id is not null", [accountId])).map((row) => [`${row.contact_id}|${row.field_id}`, row.value as string]));
  const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";
  return toCsv(
    ["Email", "Name", "Company", "Job title", "Phone", "Tags", ...fields.map((field) => field.name), "Other addresses", "First contact", "Last contact", "Emails received", "Emails sent"],
    chosen.map((person) => [person.email, person.name, person.companyName, person.jobTitle, person.phone, person.tags.map((tag) => tag.name).join(", "), ...fields.map((field) => values.get(`${person.id}|${field.id}`) ?? ""),
      person.emails.slice(1).join(", "), day(person.firstAt), day(person.lastAt), person.emailsIn, person.emailsOut]),
  );
}
