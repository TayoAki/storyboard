import { createContact, createLead, createPeopleTag, createSequence, enrollPeople, ensureLeadStages, getPerson, listLeadStages, setSequenceStatus, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as leads from "@/app/api/leads/route";
import * as leadsExport from "@/app/api/leads/export/route";
import * as move from "@/app/api/leads/[id]/move/route";
import * as stages from "@/app/api/leads/stages/route";
import * as people from "@/app/api/people/route";
import * as bulk from "@/app/api/people/bulk/route";
import * as doNotContact from "@/app/api/people/do-not-contact/route";
import * as duplicates from "@/app/api/people/duplicates/route";
import * as exportRoute from "@/app/api/people/export/route";
import * as importRoute from "@/app/api/people/import/route";
import * as merge from "@/app/api/people/merge/route";
import * as notes from "@/app/api/people/notes/route";
import * as sample from "@/app/api/people/sample/route";
import * as scan from "@/app/api/people/scan/route";
import * as segments from "@/app/api/people/segments/route";
import * as preview from "@/app/api/people/segments/preview/route";
import * as settings from "@/app/api/people/settings/route";
import * as person from "@/app/api/people/[id]/route";
import * as sequences from "@/app/api/sequences/route";
import * as enroll from "@/app/api/sequences/[id]/people/route";
import * as decide from "@/app/api/sequences/people/[id]/route";
import * as takeOut from "@/app/api/sequences/people/[id]/stop/route";
import * as sequence from "@/app/api/sequences/[id]/route";
import { leadFilterFromParams, paramsFromLeadFilter } from "@/components/leads/filter";
import { filterFromParams, paramsFromFilter } from "@/components/people/filter";
import { navBadges } from "@/lib/nav-badges";
import { cleanPeopleFilter } from "@app/core";
import { ACCOUNT, call, jobsOfType, OTHER, reset, setupDb, USER } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const add = (name: string, account = ACCOUNT) => createContact(db, account, { name, emails: [`${name.toLowerCase()}@firm.test`] });
const SEQUENCE = { name: "Follow up", autoSend: false, dailyCap: 5, sendDays: [1, 2, 3, 4, 5], sendFrom: "09:00", sendUntil: "17:00", closingLine: "Say stop.", steps: [{ waitHours: 24, mode: "draft" as const, subject: "Hello", body: "Hi {{first_name}}" }] };

describe("people", () => {
  it("adds a person with their fields, all or nothing, and names the input that is wrong", async () => {
    const made = await call(people.POST, { body: { name: "Ann", emails: ["Ann@Firm.test"], jobTitle: "Buyer" } });
    expect(made.json).toMatchObject({ ok: true });
    expect(await getPerson(db, ACCOUNT, made.json.id)).toMatchObject({ email: "ann@firm.test", companyName: "Firm", jobTitle: "Buyer" });
    expect(await call(people.POST, { body: { name: "Bob", emails: ["ann@firm.test"] } })).toMatchObject({ status: 409, json: { field: "emails", error: expect.stringContaining("Ann") } });
    expect(await call(people.POST, { body: { name: "Bob", emails: ["nonsense"] } })).toMatchObject({ status: 400, json: { field: "emails" } });
    expect((await call(people.POST, { raw: "{" })).status).toBe(400);
    expect((await call(people.POST, { body: { name: "Bob", emails: ["bob@firm.test"], fields: { invented: "x" } } })).status).toBe(409);
    expect((await call(people.GET, { url: "/?q=bob" })).json.people).toEqual([]);
    expect((await call(people.GET, { url: "/?q=ann" })).json.people).toMatchObject([{ email: "ann@firm.test" }]);
    expect((await call(people.GET, { url: "/?q=ann", as: "other" })).json.people).toEqual([]);
    expect((await call(person.PUT, { method: "PUT", params: { id: made.json.id }, body: { name: "Ann B", emails: ["ann@firm.test", "a2@firm.test"], primary: "a2@firm.test" } })).status).toBe(200);
    expect(await getPerson(db, ACCOUNT, made.json.id)).toMatchObject({ email: "a2@firm.test", companyId: null });
  });

  it("changes several at once, passing over ids that are not the caller's", async () => {
    const [mine, theirs] = [await add("Ann"), await add("Theirs", OTHER)];
    const tagId = await createPeopleTag(db, ACCOUNT, { name: "VIP" });
    expect((await call(bulk.POST, { body: { do: "tag", ids: [mine, theirs], tagId, on: true } })).json.changed).toBe(1);
    expect((await call(bulk.POST, { as: "other", body: { do: "tag", ids: [theirs], tagId, on: true } })).status).toBe(404);
    expect((await call(bulk.POST, { body: { do: "delete", ids: [mine, theirs] } })).json.changed).toBe(1);
    expect(await getPerson(db, OTHER, theirs)).not.toBeNull();
    expect((await call(bulk.POST, { body: { do: "explode", ids: [mine] } })).status).toBe(400);
  });

  it("merges, settles duplicates and takes notes only within the mailbox", async () => {
    const [a, b, theirs] = [await add("Ann"), await add("Bob"), await add("Theirs", OTHER)];
    expect((await call(merge.POST, { body: { keepId: a, goneId: theirs } })).status).toBe(404);
    expect((await call(duplicates.POST, { body: { a, b: theirs } })).status).toBe(404);
    expect((await call(notes.POST, { body: { about: { type: "contact", id: theirs }, body: "x" } })).status).toBe(404);
    expect((await call(notes.POST, { body: { about: { type: "contact", id: a }, body: "  " } })).json).toMatchObject({ field: "body" });
    expect((await call(merge.POST, { body: { keepId: a, goneId: a } })).status).toBe(400);
    expect((await call(merge.POST, { body: { keepId: a, goneId: b } })).status).toBe(200);
  });

  it("imports after a check that changes nothing, and exports what the list shows", async () => {
    const file = { filename: "l.csv", csv: "Email,Name\n=cmd@firm.test,x\nzoe@firm.test,=1+1", mapping: ["email", "name"], existing: "fill" };
    expect((await call(importRoute.POST, { body: { ...file, check: true } })).json).toMatchObject({ rows: 2, fresh: 1 });
    expect(await db.query("select 1 from contacts")).toEqual([]);
    expect((await call(importRoute.POST, { body: file })).json.id).toMatch(/^im_/);
    expect((await call(importRoute.POST, { body: { ...file, csv: "x".repeat(2_000_002) } })).status).toBe(400);
    const csv = await call(exportRoute.GET, { url: "/?q=zoe" });
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.text).toContain("zoe@firm.test,'=1+1");
    expect((await call(exportRoute.GET, { url: "/?q=zoe", as: "other" })).text).not.toContain("zoe");
    expect((await call(exportRoute.GET, { url: "/?segment=invented" })).status).toBe(404);
  });

  it("saves segments with a preview, settings, a scan, and a list of addresses not to write to", async () => {
    await add("Ann");
    expect((await call(preview.POST, { body: { filter: { q: "ann" } } })).json).toMatchObject({ total: 1, people: [{ name: "Ann" }] });
    expect((await call(segments.POST, { body: { name: "Anns", filter: { q: "ann" } } })).status).toBe(200);
    expect((await call(segments.POST, { body: { name: "anns", filter: { q: "x" } } })).json).toMatchObject({ field: "name" });
    expect((await call(settings.PUT, { method: "PUT", body: { addFrom: "nobody", ignoredDomains: [] } })).status).toBe(400);
    expect((await call(settings.PUT, { method: "PUT", body: { addFrom: "two_way", ignoredDomains: ["Partner.test "] } })).json).toMatchObject({ ignoredDomains: ["partner.test"] });
    expect((await call(scan.POST, { body: { cap: 999999 } })).status).toBe(400);
    expect((await call(scan.POST, { body: { cap: 300 } })).status).toBe(200);
    expect(await jobsOfType(db, "people-scan")).toHaveLength(1);
    expect((await call(scan.POST, { body: { cap: 300 } })).status).toBe(409);
    expect((await call(doNotContact.POST, { body: { entries: ["firm.test", "??"] } })).json).toMatchObject({ added: 1, notUnderstood: ["??"] });
  });

  it("adds sample data to a sandbox mailbox only", async () => {
    expect((await call(sample.POST, { method: "POST" })).json).toMatchObject({ people: 24, leads: 19 });
    expect((await call(sample.POST, { method: "POST" })).status).toBe(409);
    expect((await navBadges(ACCOUNT, db)).sequences).toMatchObject({ count: 1 });
    expect((await navBadges(OTHER, db)).sequences).toMatchObject({ count: 0 });
    await reset(db, "composio");
    expect((await call(sample.POST, { method: "POST" })).status).toBe(403);
  });

  it("keeps a filter in the address without losing anything", () => {
    const filter = cleanPeopleFilter({ q: "a&b", tags: ["t1", "t2"], owes: "you", quietDays: 30, minEmails: 3, lead: "open", companyId: "co_1", source: "mail", field: { id: "f1", op: "is", value: "x~y" } });
    expect(cleanPeopleFilter(filterFromParams(Object.fromEntries(new URLSearchParams(paramsFromFilter(filter)))))).toEqual(filter);
    expect(leadFilterFromParams(Object.fromEntries(new URLSearchParams(paramsFromLeadFilter({ stageId: "s", dueBy: "2027-01-02", q: "x" }, { sort: "value" }))))).toMatchObject({ filter: { stageId: "s", dueBy: "2027-01-02", q: "x" }, sort: "value" });
    expect(leadFilterFromParams({ sort: "constructor", due: "'; drop", state: "x" })).toMatchObject({ sort: "newest", filter: { dueBy: undefined, state: undefined } });
  });
});

describe("leads", () => {
  it("adds, moves and exports; never trusts what the browser says about where a lead came from", async () => {
    const made = await call(leads.POST, { body: { email: "zoe@firm.test", name: "Zoe", value: 12.5, trusted: true, trusted_email: "zoe@firm.test", createdBy: "rule" } });
    expect(made.status).toBe(200);
    expect((await db.query("select trusted, trusted_email, created_by, value_cents::int as v from leads"))[0]).toEqual({ trusted: false, trusted_email: null, created_by: "hand", v: 1250 });
    expect((await call(leads.POST, { body: { value: 1 } })).json).toMatchObject({ field: "email" });
    expect((await call(leads.POST, { body: { contactId: await add("Theirs", OTHER) } })).status).toBe(404);
    const [, second] = await listLeadStages(db, ACCOUNT);
    expect((await call(move.POST, { params: { id: made.json.id }, body: { stageId: second!.id } })).status).toBe(200);
    expect((await call(move.POST, { params: { id: made.json.id }, body: { stageId: "invented" } })).status).toBe(400);
    expect((await call(leadsExport.GET)).text).toContain("Contacted,12.5,USD");
    expect((await call(leadsExport.GET, { as: "other" })).text).not.toContain("Zoe");
  });
  it("refuses stages of another mailbox", async () => {
    await ensureLeadStages(db, ACCOUNT);
    await ensureLeadStages(db, OTHER);
    const theirs = (await listLeadStages(db, OTHER)).map(({ id, name, kind }) => ({ id, name: `${name} 2`, kind }));
    expect((await call(stages.PUT, { method: "PUT", body: { stages: theirs } })).status).toBe(409);
    expect((await listLeadStages(db, OTHER))[0]!.name).toBe("New");
  });
});

describe("sequences", () => {
  it("starts paused, says what is wrong by field, and needs a way to stop before it may send", async () => {
    const made = await call(sequences.POST, { body: SEQUENCE });
    expect((await db.query("select status from sequences"))[0]).toEqual({ status: "paused" });
    expect((await call(sequences.POST, { body: SEQUENCE })).json.issues).toHaveProperty("name");
    const wrong = await call(sequences.POST, { body: { ...SEQUENCE, name: "", autoSend: true, closingLine: "", sendDays: [], sendFrom: "17:00", enrollRuleId: "x", steps: [{ waitHours: 1, mode: "send", subject: "", body: "{{price}}" }] } });
    expect(wrong.status).toBe(400);
    expect(Object.keys(wrong.json.issues).sort()).toEqual(["closingLine", "enrollRuleId", "name", "sendDays", "sendHours", "steps.0.body", "steps.0.subject"]);
    expect((await call(sequence.PATCH, { method: "PATCH", params: { id: made.json.id }, body: { status: "active" } })).status).toBe(200);
  });

  it("starts people, explains who cannot, and never one of another mailbox", async () => {
    const id = await createSequence(db, ACCOUNT, SEQUENCE, USER);
    const [a, theirs] = [await add("Ann"), await add("Theirs", OTHER)];
    const leadId = await createLead(db, ACCOUNT, { contactId: a }, null);
    expect((await call(enroll.POST, { params: { id }, body: { people: [{ contactId: a, leadId }, { contactId: theirs }] } })).json).toMatchObject({ started: 1, refused: [{ reason: "This person was not found" }] });
    expect((await call(enroll.POST, { params: { id }, body: { people: [{ contactId: a }] } })).json).toMatchObject({ started: 0, refused: [{ reason: "Already in this sequence" }] });
    expect((await call(enroll.POST, { params: { id }, as: "other", body: { people: [{ contactId: theirs }] } })).status).toBe(404);
    expect((await call(sequence.DELETE, { method: "DELETE", params: { id } })).status).toBe(409);
  });

  it("takes an answer only when there is a question", async () => {
    const id = await createSequence(db, ACCOUNT, SEQUENCE, USER);
    await setSequenceStatus(db, ACCOUNT, id, "active", USER);
    const { started: [enrollmentId] } = await enrollPeople(db, ACCOUNT, id, [{ contactId: await add("Ann") }], { userId: USER });
    for (const what of ["went_out", "try_again", "skip", "draft_sent", "draft_skip"]) expect((await call(decide.POST, { params: { id: enrollmentId! }, body: { do: what } })).status, what).toBe(409);
    expect((await call(decide.POST, { params: { id: enrollmentId! }, body: { do: "send" } })).status).toBe(400);
    expect((await call(takeOut.POST, { params: { id: enrollmentId! } })).status).toBe(200);
  });
});
