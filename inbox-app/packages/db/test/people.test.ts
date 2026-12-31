import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addPeopleNote, checkPeopleImport, countAccountData, createCompany, createContact, createDb, createLead, createPeopleField, createPeopleTag, createSequence, deleteAccountData, deleteCompany, deleteContacts, discoverAccountTables, duplicatePeople, ensureLeadStages, exportPeople, fillPeopleSample, getAccount,
  getCompany, getPeopleImport, getPerson, importPeople, latestPeopleScan, leadReport, listCompanies, listLeads, listLeadStages, listLostReasons, listMerges, listPeople, listPeopleNotes, mailReaderFor, markNotSame, mergePeople, migrate, moveLead, peopleTimeline, recordPeopleMessage,
  requestPeopleScan, runPeopleScan, saveLeadStages, savePeopleSegment, savePeopleSettings, setFieldValues, tagPeople, undoMerge, undoPeopleImport, updateContact, updateLead, type Db, type SeenMessage,
} from "../src/index";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgres://inbox:inbox@localhost:5432/inbox_test";
const ME = "acct_me";
const THEM = "acct_them";
const OWN = "me@mycompany.test";
let db: Db;
beforeAll(async () => {
  db = createDb(TEST_URL);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
});
beforeEach(async () => {
  await db.query("delete from users");
  await db.query("delete from jobs");
  await db.query("insert into users (id, email, name) values ('u1', $1, 'Me'), ('u2', 'them@else.test', null)", [OWN]);
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ($1, 'u1', 'sandbox', $2), ($3, 'u2', 'sandbox', 'them@else.test')", [ME, OWN, THEM]);
});
afterAll(() => db.close());

let count = 0;
const mail = (extra: Partial<SeenMessage> = {}): SeenMessage => ({ id: `m${++count}`, threadId: "t1", from: { name: "Dana Reed", email: "Dana@Acme.test" }, to: [OWN], subject: "Hello", receivedAt: new Date("2026-12-01T10:00:00Z"), isOutbound: false, ...extra });
const note = (message: SeenMessage, account = ME) => recordPeopleMessage(db, account, account === ME ? OWN : "them@else.test", message);
const person = async (email: string) => (await listPeople(db, ME, { q: email })).people[0]!;

describe("people from real mail", () => {
  it("makes a person and their company, counts each email once, and keeps first and last contact", async () => {
    const first = mail();
    await note(first);
    await note(first);
    await note(mail({ from: { email: OWN }, to: ["dana@acme.test", "gus@gmail.com"], isOutbound: true, receivedAt: new Date("2026-12-05T10:00:00Z") }));
    await note(mail({ from: { name: "Dana Reed-Holt", email: "dana@acme.test" }, receivedAt: new Date("2026-11-01T10:00:00Z") })); // older mail read later does not change the name
    expect(await person("dana@")).toMatchObject({ name: "Dana Reed", companyName: "Acme", emailsIn: 2, emailsOut: 1, firstAt: new Date("2026-11-01T10:00:00Z"), lastAt: new Date("2026-12-05T10:00:00Z") });
    expect(await person("gus@")).toMatchObject({ name: null, companyId: null, emailsOut: 1 });
    expect((await listCompanies(db, ME)).companies).toMatchObject([{ name: "Acme", domain: "acme.test", people: 1, emailsIn: 2 }]);
  });

  it("leaves out newsletters, no-reply addresses, automatic replies and the owner", async () => {
    await note(mail({ from: { email: "news@brand.test" }, headers: { listId: "<x>" } }));
    await note(mail({ from: { email: "no-reply@brand.test" } }));
    await note(mail({ from: { email: "sam@away.test" }, headers: { autoSubmitted: "auto-replied" } }));
    await note(mail({ from: { email: OWN }, to: [OWN], isOutbound: true }));
    expect((await listPeople(db, ME)).total).toBe(0);
  });

  it("makes one person when the same address is seen by two workers at once", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, i) => note(mail({ receivedAt: new Date(Date.UTC(2026, 11, 1 + i)) }))));
    expect((await listPeople(db, ME)).people).toMatchObject([{ emailsIn: 8 }]);
    expect((await db.query("select 1 from contacts")).length).toBe(1);
  });

  it("respects who may be added, and a person or company the user deleted stays away", async () => {
    await savePeopleSettings(db, ME, { addFrom: "two_way", ignoredDomains: [] });
    await note(mail());
    expect((await listPeople(db, ME)).total).toBe(0);
    await note(mail({ from: { email: OWN }, to: ["dana@acme.test"], isOutbound: true }));
    const dana = await person("dana@");
    expect(dana).toMatchObject({ name: "Dana Reed", emailsIn: 1, emailsOut: 1 }); // what was seen before counts
    await deleteCompany(db, ME, dana.companyId!);
    expect(await deleteContacts(db, ME, [dana.id])).toBe(1);
    await note(mail({ from: { email: OWN }, to: ["dana@acme.test"], isOutbound: true }));
    expect((await listPeople(db, ME)).total).toBe(0);
    await note(mail({ from: { email: OWN }, to: ["lee@acme.test"], isOutbound: true }));
    expect((await person("lee@")).companyId).toBeNull();
    // Adding them by hand is a new decision.
    const id = await createContact(db, ME, { name: "Dana", emails: ["dana@acme.test"] });
    expect(await getPerson(db, ME, id)).toMatchObject({ emailsOut: 2 });
  });

  it("a name the user chose is not overwritten by mail", async () => {
    await note(mail());
    const dana = await person("dana@");
    await updateContact(db, ME, dana.id, { name: "Dana (landlord)", emails: dana.emails, companyId: dana.companyId });
    await note(mail({ receivedAt: new Date("2026-12-20T10:00:00Z"), from: { name: "D. Reed", email: "dana@acme.test" } }));
    expect(await person("dana@")).toMatchObject({ name: "Dana (landlord)", companyName: "Acme" });
  });

  it("reads the existing mailbox in pages, picking up where it stopped, and never counts twice", async () => {
    const account = (await getAccount(db, ME))!;
    for (let i = 0; i < 7; i++) await db.query("insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, subject, body, created_at) values ($1, $2, $3, 'inbound', 'P', $4, $5, 'S', 'B', now() - make_interval(days => $6))", [`s${i}`, ME, `th${i}`, `p${i}@firm.test`, OWN, i]);
    const id = await requestPeopleScan(db, ME, 1000);
    await expect(requestPeopleScan(db, ME, 1000)).rejects.toThrow("already");
    const reader = mailReaderFor(db, account);
    let pages = 0;
    const flaky = { ...reader, listThreads: async (input: any) => { if (++pages === 3) throw new Error("timeout"); return reader.listThreads(input); } };
    await expect(runPeopleScan(db, flaky, account, id, { pageSize: 2 })).rejects.toThrow("timeout");
    expect(await latestPeopleScan(db, ME)).toMatchObject({ status: "scanning", threads: 4 });
    expect(await runPeopleScan(db, reader, account, id, { pageSize: 2 })).toBe("done");
    expect(await latestPeopleScan(db, ME)).toMatchObject({ status: "done", threads: 7, emails: 7, truncated: false });
    const again = await requestPeopleScan(db, ME, 1000);
    await runPeopleScan(db, reader, account, again, {});
    expect((await listPeople(db, ME)).people.map((entry) => entry.emailsIn)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
});

describe("finding people", () => {
  it("filters by text, tag, field, quiet time and who owes whom, only in this mailbox", async () => {
    const a = await createContact(db, ME, { name: "Ann 100%", emails: ["ann@one.test"] });
    const b = await createContact(db, ME, { name: "Bob", emails: ["bob@two.test"] });
    await createContact(db, THEM, { name: "Ann", emails: ["ann@one.test"] });
    const tag = await createPeopleTag(db, ME, { name: "VIP" });
    const theirTag = await createPeopleTag(db, THEM, { name: "VIP" });
    await tagPeople(db, ME, [a], tag, true);
    await expect(tagPeople(db, ME, [a], theirTag, true)).rejects.toThrow("not found");
    const field = await createPeopleField(db, ME, { name: "City", appliesTo: "contact", type: "text" });
    await setFieldValues(db, ME, { type: "contact", id: b }, { [field]: "Leeds" });
    await db.query("insert into reply_threads (id, mail_account_id, thread_id, state, contact_email, subject, since, last_message_id, last_message_at) values ('r1', $1, 't', 'waiting', 'bob@two.test', 'S', now(), 'm', now()), ('r2', $1, 't2', 'needs_reply', 'bob@two.test', 'S', now(), 'm', now())", [ME]);
    const ids = async (filter: object) => (await listPeople(db, ME, filter)).people.map((entry) => entry.id).sort();
    expect(await ids({ q: "100%" })).toEqual([a]);
    expect(await ids({ q: "_" })).toEqual([]);
    expect(await ids({ tags: [tag] })).toEqual([a]);
    expect(await ids({ field: { id: field, op: "is", value: "leeds" } })).toEqual([b]);
    expect(await ids({ field: { id: field, op: "empty" } })).toEqual([a]);
    expect(await ids({ owes: "you" })).toEqual([b]);
    expect(await ids({ owes: "them" })).toEqual([]); // the more pressing one counts
    expect(await ids({})).toEqual([a, b].sort());
    expect(await getPerson(db, THEM, a)).toBeNull();
    await expect(savePeopleSegment(db, ME, { name: "All", filter: { nonsense: 1 } })).rejects.toThrow("condition");
  });
});

describe("merging", () => {
  it("moves everything over, and undoing puts it back exactly", async () => {
    const keep = await createContact(db, ME, { name: "Dana Reed", emails: ["dana@acme.test"] });
    const gone = await createContact(db, ME, { name: "Reed, Dana", emails: ["dana@home.test", "d2@home.test"], jobTitle: "Buyer", companyName: "Home & Co" });
    const [one, two] = [await createPeopleTag(db, ME, { name: "One" }), await createPeopleTag(db, ME, { name: "Two" })];
    await tagPeople(db, ME, [keep, gone], one, true);
    await tagPeople(db, ME, [gone], two, true);
    const field = await createPeopleField(db, ME, { name: "City", appliesTo: "contact", type: "text" });
    await setFieldValues(db, ME, { type: "contact", id: gone }, { [field]: "Leeds" });
    await addPeopleNote(db, ME, { type: "contact", id: gone }, "Likes tea", "u1");
    const lead = await createLead(db, ME, { contactId: gone, title: "Tea set" }, "u1");
    expect((await duplicatePeople(db, ME)).pairs).toMatchObject([{ reason: "They have the same name" }]);
    const look = async () => JSON.stringify([await getPerson(db, ME, keep), await getPerson(db, ME, gone), await listPeopleNotes(db, ME, { type: "contact", id: gone }), (await listLeads(db, ME)).leads.map((entry) => [entry.id, entry.contactId])]);
    const before = await look();

    await expect(mergePeople(db, THEM, keep, gone)).rejects.toThrow("not found");
    const merge = await mergePeople(db, ME, keep, gone, { company: "gone" }, "u1");
    expect(await getPerson(db, ME, gone)).toBeNull();
    const merged = (await getPerson(db, ME, keep))!;
    expect(merged).toMatchObject({ name: "Dana Reed", email: "dana@acme.test", jobTitle: "Buyer", companyName: "Home & Co", openLeads: 1 });
    expect(merged.emails).toHaveLength(3);
    expect(merged.tags.map((tag) => tag.name)).toEqual(["One", "Two"]);
    expect((await peopleTimeline(db, ME, keep, { kind: "notes" })).entries).toMatchObject([{ text: "Likes tea", by: "Me" }]);
    expect((await listLeads(db, ME, { contactId: keep })).leads[0]!.id).toBe(lead);

    await expect(undoMerge(db, THEM, merge)).rejects.toThrow("not found");
    await undoMerge(db, ME, merge, "u1");
    expect(await look()).toBe(before);
    await expect(undoMerge(db, ME, merge)).rejects.toThrow("already undone");
    expect((await duplicatePeople(db, ME)).pairs).toEqual([]); // the user has said they are two people
    expect((await listMerges(db, ME))[0]).toMatchObject({ goneName: "Reed, Dana", keptName: "Dana Reed" });
  });

  it("undoing keeps what the user changed since, and refuses when an address went elsewhere", async () => {
    const keep = await createContact(db, ME, { name: "A B", emails: ["a@x.test"] });
    const gone = await createContact(db, ME, { name: "C D", emails: ["c@y.test"], phone: "123" });
    const merge = await mergePeople(db, ME, keep, gone);
    await updateContact(db, ME, keep, { name: "New name", emails: ["a@x.test", "c@y.test"], phone: "123" });
    await undoMerge(db, ME, merge);
    expect(await getPerson(db, ME, keep)).toMatchObject({ name: "New name", emails: ["a@x.test"], phone: null });
    const second = await mergePeople(db, ME, keep, gone);
    await updateContact(db, ME, keep, { name: "New name", emails: ["a@x.test"] });
    await expect(undoMerge(db, ME, second)).rejects.toThrow("cannot be undone");
  });

  it("a merge into somebody merged before can be taken apart in either order", async () => {
    const [a, b, c] = [await createContact(db, ME, { name: "A", emails: ["a@x.test"] }), await createContact(db, ME, { name: "B", emails: ["b@x.test"] }), await createContact(db, ME, { name: "C", emails: ["c@x.test"] })];
    const first = await mergePeople(db, ME, a, b);
    const second = await mergePeople(db, ME, c, a);
    await undoMerge(db, ME, first); // b comes out of c
    expect((await getPerson(db, ME, b))!.emails).toEqual(["b@x.test"]);
    await undoMerge(db, ME, second);
    for (const [id, email] of [[a, "a@x.test"], [b, "b@x.test"], [c, "c@x.test"]] as const) expect((await getPerson(db, ME, id))!.emails).toEqual([email]);
    await expect(markNotSame(db, ME, a, a)).rejects.toThrow();
  });
});

describe("CSV files", () => {
  const input = (csv: string, mapping: string[], existing: "fill" | "replace" | "skip" = "fill") => ({ filename: "list.csv", csv, mapping, existing });
  it("checks first, then brings people in with their tags, company and own fields; every line is accounted for", async () => {
    await createContact(db, ME, { name: "Bob", emails: ["bob@two.test"] });
    const field = await createPeopleField(db, ME, { name: "Size", appliesTo: "contact", type: "number" });
    const file = input("Email,Name,Company,Tags,Size,Note\nann@one.test,Ann,One Ltd,\"VIP, Press\",12,Met in May\nBOB@two.test,Robert,Two Ltd,VIP,big,\nnope,X,,,,\nann@one.test,Ann again,,,,\n", ["email", "name", "company", "tags", `field:${field}`, "note"]);
    expect(await checkPeopleImport(db, ME, file)).toMatchObject({ rows: 4, fresh: 1, known: 1, unusable: [{ line: 4 }, { line: 5, problem: "The same address as line 2" }], warnings: [{ line: 3 }] });
    expect((await listPeople(db, ME)).total).toBe(1);
    const id = await importPeople(db, ME, file, "u1");
    expect((await getPeopleImport(db, ME, id))!.info).toMatchObject({ created: 1, updated: 1, skipped: 2 });
    expect(await person("ann@")).toMatchObject({ name: "Ann", companyName: "One Ltd", source: "import" });
    expect(await person("bob@")).toMatchObject({ name: "Bob", tags: [{ name: "VIP" }] }); // "fill" does not replace
    await importPeople(db, ME, { ...file, existing: "replace" });
    expect(await person("bob@")).toMatchObject({ name: "Robert", companyName: "Two Ltd" });
    expect(await getPeopleImport(db, THEM, id)).toBeNull();
  });
  it("refuses a file without an address column, and mappings that make no sense", async () => {
    await expect(importPeople(db, ME, input("Email\na@b.test", [""]))).rejects.toThrow("which column");
    await expect(importPeople(db, ME, input("Email,Name\na@b.test,x", ["email"]))).rejects.toThrow("do not fit");
    await expect(importPeople(db, ME, input("Email,Name\na@b.test,x", ["email", "email"]))).rejects.toThrow("Two columns");
    await expect(importPeople(db, ME, input("Email,Name\na@b.test,x", ["email", "field:other"]))).rejects.toThrow("no longer exists");
  });
  it("a named company takes the domain of the address, and none is made that nobody uses", async () => {
    await importPeople(db, ME, input("Email,Company\nann@pellworks.test,Pell Works\nbob@gmail.com,Bobco", ["email", "company"]));
    expect((await listCompanies(db, ME, {})).companies.map((row) => [row.name, row.domain]).sort()).toEqual([["Bobco", null], ["Pell Works", "pellworks.test"]]);
    await importPeople(db, ME, input("Email,Company\nann@pellworks.test,Another\ncat@pellworks.test,", ["email", "company"]));
    expect((await listCompanies(db, ME, {})).companies).toHaveLength(2);
    expect((await person("cat@")).companyName).toBe("Pell Works");
  });
  it("undoing takes out only those who are still nothing but an import", async () => {
    const id = await importPeople(db, ME, input("Email\na@x.test\nb@x.test\nc@x.test\nd@x.test", ["email"]));
    await note(mail({ from: { email: "a@x.test" } }));
    await createLead(db, ME, { contactId: (await person("b@")).id }, null);
    expect(await undoPeopleImport(db, ME, id)).toEqual({ removed: 2, kept: 2 });
    expect((await listPeople(db, ME)).people.map((entry) => entry.email).sort()).toEqual(["a@x.test", "b@x.test"]);
    await expect(undoPeopleImport(db, ME, id)).rejects.toThrow("already undone");
  });
  it("exports harmless cells that import again unchanged", async () => {
    await createContact(db, ME, { name: "=HYPERLINK(1)", emails: ["x@one.test"], phone: "+44 1632 960001", companyName: "@Home" });
    const csv = await exportPeople(db, ME, {});
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain("'+44 1632");
    expect(csv).toContain("'@Home");
    await db.query("delete from contacts");
    await importPeople(db, ME, input(csv, ["email", "name", "company", "", "phone", "", "", "", "", "", ""]));
    expect(await person("x@")).toMatchObject({ name: "=HYPERLINK(1)", phone: "+44 1632 960001", companyName: "@Home" });
  });
});

describe("leads", () => {
  it("keeps the pipeline whole: stages in use move their leads, and won and lost always exist", async () => {
    await ensureLeadStages(db, ME);
    const stages = await listLeadStages(db, ME);
    const id = await createLead(db, ME, { email: "a@one.test", title: "Shelves", value: 1250.5, currency: "GBP" }, "u1");
    await moveLead(db, ME, id, { stageId: stages[1]!.id }, "u1");
    const without = stages.filter((stage) => stage.name !== "Contacted").reverse();
    await expect(saveLeadStages(db, ME, without)).rejects.toThrow("still has leads");
    await expect(saveLeadStages(db, ME, without, { [stages[1]!.id]: stages[4]!.id })).rejects.toThrow("still has leads");
    await saveLeadStages(db, ME, without, { [stages[1]!.id]: stages[0]!.id });
    expect((await listLeadStages(db, ME)).map((stage) => stage.name)).toEqual(["Lost", "Won", "Offer made", "Talking", "New"]);
    expect((await listLeads(db, ME)).leads[0]).toMatchObject({ stageName: "New", valueCents: 125050, ownerId: "u1" });
    await expect(saveLeadStages(db, ME, without.filter((stage) => stage.kind !== "won"))).rejects.toThrow("Keep at least");
  });
  it("records why a lead was lost and forgets it when the lead opens again; refuses what is not this mailbox's", async () => {
    const id = await createLead(db, ME, { email: "a@one.test" }, null);
    const stages = await listLeadStages(db, ME);
    const [reason] = await listLostReasons(db, ME);
    await moveLead(db, ME, id, { stageId: stages[5]!.id, lostReasonId: reason!.id, lostNote: "Too late" }, "u1");
    expect((await listLeads(db, ME)).leads[0]).toMatchObject({ kind: "lost", lostReason: reason!.name, lostNote: "Too late" });
    expect((await listLeads(db, ME)).leads[0]!.closedAt).not.toBeNull();
    await moveLead(db, ME, id, { stageId: stages[0]!.id }, "u1");
    expect((await listLeads(db, ME)).leads[0]).toMatchObject({ kind: "open", lostReason: null, lostNote: null, closedAt: null });
    await ensureLeadStages(db, THEM);
    const [foreign] = await listLeadStages(db, THEM);
    await expect(moveLead(db, ME, id, { stageId: foreign!.id }, null)).rejects.toThrow("from the list");
    await expect(updateLead(db, ME, id, { ownerId: "u2" }, null)).rejects.toThrow("uses this mailbox");
    await expect(updateLead(db, THEM, id, { title: "Mine" }, null)).rejects.toThrow("not found");
  });
  it("reports by source and stage for the period", async () => {
    const won = await createLead(db, ME, { email: "a@one.test", source: "Fair", value: 100 }, null);
    await createLead(db, ME, { email: "b@one.test", source: "Fair", value: 50, currency: "EUR" }, null);
    const old = await createLead(db, ME, { email: "c@one.test", source: "Form" }, null);
    const stages = await listLeadStages(db, ME);
    await db.query("update leads set created_at = now() - interval '4 days' where id = $1", [won]);
    await db.query("update people_events set at = now() - interval '4 days' where lead_id = $1", [won]);
    await moveLead(db, ME, won, { stageId: stages[4]!.id }, null);
    await db.query("update leads set created_at = now() - interval '200 days' where id = $1", [old]);
    const report = await leadReport(db, ME, 90);
    expect(report).toMatchObject({ total: 2, open: 1, won: 1, wonValue: [{ currency: "USD", cents: 10000 }], openValue: [{ currency: "EUR", cents: 5000 }] });
    expect(report.sources).toMatchObject([{ source: "Fair", leads: 2, won: 1, medianDaysToWin: 4 }]);
    expect(report.stages[0]).toMatchObject({ name: "New", now: 1, reached: 2, medianDays: 4 });
    expect((await leadReport(db, ME, null)).total).toBe(3);
    expect(await leadReport(db, THEM, null)).toMatchObject({ total: 0, sources: [] });
  });
});

describe("the account's data", () => {
  it("the sample fills every screen once, in a sandbox only; export and delete cover every table", async () => {
    const account = (await getAccount(db, ME))!;
    await expect(fillPeopleSample(db, { ...account, provider: "composio" }, null)).rejects.toThrow("sandbox");
    expect(await fillPeopleSample(db, account, "u1")).toEqual({ people: 24, leads: 19, sequences: 2 });
    await expect(fillPeopleSample(db, account, "u1")).rejects.toThrow("already");
    expect((await listPeople(db, ME)).total).toBe(24);
    expect((await listCompanies(db, ME)).total).toBe(12);
    expect((await listLeads(db, ME, { state: "open" })).total).toBe(11);
    await importPeople(db, ME, { filename: "x.csv", csv: "Email\nz@z.test", mapping: ["email"], existing: "fill" });
    const all = (await listPeople(db, ME)).people;
    await mergePeople(db, ME, all[0]!.id, all[1]!.id);
    await markNotSame(db, ME, all[2]!.id, all[3]!.id);
    await requestPeopleScan(db, ME, 300);

    const { rows } = { rows: await db.query<{ table_name: string }>("select tablename as table_name from pg_tables where schemaname = 'public' and (tablename ~ '^(people|contact|lead_|sequence|compan)' or tablename in ('leads', 'do_not_contact', 'contacts'))") };
    const covered = new Set((await discoverAccountTables(db)).map((entry) => entry.table));
    expect(rows.map((row) => row.table_name).filter((name) => !covered.has(name))).toEqual([]);
    const counts = await countAccountData(db, ME);
    expect(rows.filter((row) => row.table_name !== "leads_contacted" && (counts.find((entry) => entry.table === row.table_name)?.rows ?? 0) === 0)).toEqual([]);

    await createSequence(db, THEM, { name: "Theirs", autoSend: false, dailyCap: 1, sendDays: [1], sendFrom: "09:00", sendUntil: "10:00", steps: [{ waitHours: 1, mode: "draft", subject: "a", body: "b" }] }, "u1");
    await deleteAccountData(db, ME);
    expect((await countAccountData(db, ME)).filter((entry) => entry.rows > 0)).toEqual([]);
    expect(await db.query("select 1 from sequences where mail_account_id = $1", [THEM])).toHaveLength(1);
  });

  it("a company the user makes takes in the people of its domain", async () => {
    await createContact(db, ME, { name: "A", emails: ["a@new.test"], companyId: null });
    const id = await createCompany(db, ME, { name: "New Co", domain: "https://www.new.test/about" });
    expect(await getCompany(db, ME, id)).toMatchObject({ domain: "new.test", people: 1 });
    await expect(createCompany(db, ME, { name: "Mail", domain: "gmail.com" })).rejects.toThrow("Public mail services");
    await expect(createCompany(db, ME, { name: "Again", domain: "new.test" })).rejects.toThrow("already have");
  });
});
