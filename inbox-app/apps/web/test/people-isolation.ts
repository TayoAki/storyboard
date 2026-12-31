import { addDoNotContact, addLostReason, addPeopleNote, createCompany, createContact, createLead, createPeopleField, createPeopleTag, createSequence, enrollPeople, importPeople, mergePeople, savePeopleSegment, type Db } from "@app/db";
import * as company from "@/app/api/people/companies/[id]/route";
import * as doNotContact from "@/app/api/people/do-not-contact/[id]/route";
import * as peopleField from "@/app/api/people/fields/[id]/route";
import * as undoImport from "@/app/api/people/import/[id]/undo/route";
import * as undoMerge from "@/app/api/people/merge/[id]/undo/route";
import * as peopleNote from "@/app/api/people/notes/[id]/route";
import * as person from "@/app/api/people/[id]/route";
import * as segment from "@/app/api/people/segments/[id]/route";
import * as peopleTag from "@/app/api/people/tags/[id]/route";
import * as lead from "@/app/api/leads/[id]/route";
import * as moveLead from "@/app/api/leads/[id]/move/route";
import * as lostReason from "@/app/api/leads/lost-reasons/[id]/route";
import * as sequence from "@/app/api/sequences/[id]/route";
import * as sequencePeople from "@/app/api/sequences/[id]/people/route";
import * as sequencePause from "@/app/api/sequences/[id]/pause/route";
import * as takeOut from "@/app/api/sequences/people/[id]/stop/route";
import * as sequencePerson from "@/app/api/sequences/people/[id]/route";
import { ACCOUNT, USER } from "./helpers";

/** People, leads and sequences for auth-isolation-routes.test.ts: what the first person has, and every route that takes one of its ids. */

const STAGE = "stage_for_moving";
const SEQUENCE = { name: "Private sequence", autoSend: false, dailyCap: 5, sendDays: [1], sendFrom: "09:00", sendUntil: "17:00", steps: [{ waitHours: 24, mode: "draft" as const, subject: "Private subject", body: "Private words" }] };
/** People, leads and sequences, all the first person's. */
export async function peopleFixtures(db: Db) {
  const add = (name: string) => createContact(db, ACCOUNT, { name: `Private ${name}`, emails: [`${name}@supplier.test`], companyId: null });
  const contact = await add("pat");
  const leadId = await createLead(db, ACCOUNT, { contactId: contact, title: "Private lead" }, null);
  await db.query("insert into lead_stages (id, mail_account_id, name, kind, position) values ($1, $2, 'Private stage', 'open', 9)", [STAGE, ACCOUNT]);
  const sequenceId = await createSequence(db, ACCOUNT, SEQUENCE, USER);
  const enrolled = await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId: contact, leadId }], { userId: USER });
  // One more person, whose last step went wrong: somebody has to decide.
  const { started: [held] } = await enrollPeople(db, ACCOUNT, sequenceId, [{ contactId: await add("held") }], { userId: USER });
  await db.query("update sequence_enrollments set status = 'held', run_at = null where id = $1", [held]);
  await db.query("insert into sequence_sends (id, mail_account_id, enrollment_id, step_id, step_number, sequence_version, mode, mode_reason, status, to_email, subject, body) select 'se_private', $1, e.id, e.next_step_id, 1, 1, 'send', '', 'failed', e.email, 'Private', 'Private' from sequence_enrollments e where e.id = $2", [ACCOUNT, held]);
  await addDoNotContact(db, ACCOUNT, ["blocked@supplier.test"]);
  const [blocked] = await db.query("select id from do_not_contact where mail_account_id = $1", [ACCOUNT]);
  return {
    contact, lead: leadId, spareContact: await add("spare"), company: await createCompany(db, ACCOUNT, { name: "Private company" }), merge: await mergePeople(db, ACCOUNT, await add("one"), await add("two")),
    peopleTag: await createPeopleTag(db, ACCOUNT, { name: "Private tag" }), peopleField: await createPeopleField(db, ACCOUNT, { name: "Private field", appliesTo: "contact", type: "text" }), segment: await savePeopleSegment(db, ACCOUNT, { name: "Private segment", filter: { q: "private" } }),
    note: await addPeopleNote(db, ACCOUNT, { type: "contact", id: contact }, "Private note", null), imported: await importPeople(db, ACCOUNT, { filename: "private.csv", csv: "Email\nimported@supplier.test", mapping: ["email"], existing: "fill" }),
    doNotContact: blocked.id as string, lostReason: await addLostReason(db, ACCOUNT, "Private reason"), sequence: sequenceId, spareSequence: await createSequence(db, ACCOUNT, { ...SEQUENCE, name: "Private spare sequence" }, USER), enrollment: enrolled.started[0]!, heldEnrollment: held!,
  };
}

type Ids = Awaited<ReturnType<typeof peopleFixtures>>;
export const PEOPLE_ATTEMPTS: { name: string; module: object; method: string; id: keyof Ids; body?: unknown }[] = [
  { name: "person", module: person, method: "PUT", id: "contact", body: { name: "Taken over", emails: ["pat@supplier.test"] } },
  { name: "company", module: company, method: "PUT", id: "company", body: { name: "Taken over" } },
  { name: "people tag", module: peopleTag, method: "PATCH", id: "peopleTag", body: { name: "Taken over", tone: "good" } },
  { name: "people field", module: peopleField, method: "PATCH", id: "peopleField", body: { name: "Taken over" } },
  { name: "people note", module: peopleNote, method: "PATCH", id: "note", body: { body: "Taken over" } },
  { name: "segment", module: segment, method: "PUT", id: "segment", body: { name: "Taken over", filter: { q: "x" } } },
  { name: "undo a merge", module: undoMerge, method: "POST", id: "merge" },
  { name: "undo an import", module: undoImport, method: "POST", id: "imported" },
  { name: "take off the do-not-contact list", module: doNotContact, method: "DELETE", id: "doNotContact" },
  { name: "lead", module: lead, method: "PATCH", id: "lead", body: { title: "Taken over" } },
  { name: "move a lead", module: moveLead, method: "POST", id: "lead", body: { stageId: STAGE } },
  { name: "lost reason", module: lostReason, method: "PATCH", id: "lostReason", body: { name: "Taken over" } },
  { name: "sequence", module: sequence, method: "PUT", id: "sequence", body: { ...SEQUENCE, name: "Taken over" } },
  { name: "sequence switch", module: sequence, method: "PATCH", id: "sequence", body: { status: "active" } },
  { name: "add to a sequence", module: sequencePeople, method: "POST", id: "sequence", body: { people: [{ contactId: "invented" }] } },
  { name: "take out of a sequence", module: takeOut, method: "POST", id: "enrollment" },
  { name: "decide about a sequence step", module: sequencePerson, method: "POST", id: "heldEnrollment", body: { do: "skip" } },
  { name: "pause a sequence", module: sequencePause, method: "POST", id: "sequence" },
  { name: "delete a sequence", module: sequence, method: "DELETE", id: "spareSequence" },
  { name: "delete a lost reason", module: lostReason, method: "DELETE", id: "lostReason" },
  { name: "delete a lead", module: lead, method: "DELETE", id: "lead" },
  { name: "delete a segment", module: segment, method: "DELETE", id: "segment" },
  { name: "delete a people note", module: peopleNote, method: "DELETE", id: "note" },
  { name: "delete a people field", module: peopleField, method: "DELETE", id: "peopleField" },
  { name: "delete a people tag", module: peopleTag, method: "DELETE", id: "peopleTag" },
  { name: "delete a company", module: company, method: "DELETE", id: "company" },
  { name: "delete a person", module: person, method: "DELETE", id: "spareContact" },
];
