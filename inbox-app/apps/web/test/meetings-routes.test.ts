import { createCalendarEvent, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as createMeeting } from "@/app/api/meetings/route";
import { PUT as changeMeeting } from "@/app/api/meetings/[id]/route";
import { POST as attach } from "@/app/api/meetings/[id]/attach/route";
import { POST as addAction } from "@/app/api/meetings/[id]/actions/route";
import { POST as addNote } from "@/app/api/meetings/[id]/notes/route";
import { GET as briefState, POST as prepare } from "@/app/api/meetings/[id]/brief/route";
import { GET as followUps, POST as followUp } from "@/app/api/meetings/[id]/follow-up/route";
import { PATCH as changeAction } from "@/app/api/meetings/actions/[id]/route";
import { PUT as changeNote } from "@/app/api/meetings/notes/[id]/route";
import { PUT as settings } from "@/app/api/meetings/settings/route";
import { POST as createTemplate } from "@/app/api/meetings/templates/route";
import { classifyRequest } from "@/lib/auth/access";
import { navBadges } from "@/lib/nav-badges";
import { ACCOUNT, call, reset, setupDb } from "./helpers";
import { OWN_MEETING } from "./meetings-attempts";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const event = async (people = ["dana@supplier.test"]) => {
  const made = await createCalendarEvent(db, ACCOUNT, { title: "Quote", description: "", location: "", allDay: false, startDay: "2030-01-01", startTime: "09:00", endDay: "2030-01-01", endTime: "10:00", timezone: "UTC", repeat: null, busy: true, people });
  if (!made.ok) throw new Error(made.error);
  return made.id;
};

describe("meeting routes", () => {
  it("add and change a meeting by hand, and refuse what makes no sense", async () => {
    const made = await call(createMeeting, { body: OWN_MEETING });
    expect(made.status).toBe(200);
    expect((await call(changeMeeting, { params: { id: made.json.id }, body: { ...OWN_MEETING, endTime: "08:00" } })).status).toBe(400);
    expect((await call(createMeeting, { body: { ...OWN_MEETING, people: ["not an address"] } })).status).toBe(400);
    expect((await call(createMeeting, { body: { title: 7 } })).status).toBe(400);
    expect((await call(changeMeeting, { params: { id: await event() }, body: OWN_MEETING })).status).toBe(404);
    expect((await call(createMeeting, { as: "nobody", body: OWN_MEETING })).status).toBe(401);
  });
  it("a note is written under the person's name, and an old version is not saved over a new one", async () => {
    const id = await event();
    const made = await call(addNote, { params: { id }, body: { body: "<b>Hello</b>" } });
    expect(made.status).toBe(200);
    expect((await db.query("select author, body from meeting_notes"))[0]).toMatchObject({ body: "<b>Hello</b>", author: expect.stringMatching(/.+/) });
    expect((await call(changeNote, { params: { id: made.json.id }, body: { body: "Two", version: 1 } })).status).toBe(200);
    expect((await call(changeNote, { params: { id: made.json.id }, body: { body: "Three", version: 1 } })).status).toBe(409);
    expect((await call(addNote, { params: { id }, body: { body: "   " } })).status).toBe(400);
    expect((await call(addNote, { params: { id: "%" }, body: { body: "x" } })).status).toBe(404);
  });
  it("another person's meeting cannot be named as the place to move notes to, nor its event be written on", async () => {
    const mine = (await call(createMeeting, { as: "other", body: OWN_MEETING })).json.id;
    const theirs = await event();
    expect((await call(attach, { as: "other", params: { id: mine }, body: { to: theirs } })).status).toBe(404);
    expect((await call(addNote, { as: "other", params: { id: theirs }, body: { body: "x" } })).status).toBe(404);
    expect(await db.query("select 1 from meetings where mail_account_id = $1", [ACCOUNT])).toHaveLength(0);
  });
  it("asks the worker to prepare, and only with someone to prepare for", async () => {
    const id = await event();
    expect((await call(briefState, { method: "GET", params: { id } })).status).toBe(404);
    expect((await call(prepare, { params: { id } })).status).toBe(200);
    expect((await call(briefState, { method: "GET", params: { id } })).json).toMatchObject({ status: "queued" });
    expect(await db.query("select 1 from jobs where type = 'meeting-brief'")).toHaveLength(1);
    expect((await call(prepare, { params: { id: await event([]) } })).status).toBe(400);
  });
  it("a follow-up is queued as a draft to exactly the people given, and never sent", async () => {
    const id = await event();
    expect((await call(followUp, { params: { id }, body: { to: [], cc: [], subject: "x", body: "x" } })).status).toBe(400);
    expect((await call(followUp, { params: { id }, body: { to: ["Dana@supplier.test"], cc: [], subject: "After", body: "Text" } })).status).toBe(200);
    expect(await db.query("select kind, draft_input->'to' as recipients from mailbox_batches")).toEqual([{ kind: "save_draft", recipients: ["dana@supplier.test"] }]);
    expect((await call(followUps, { method: "GET", params: { id } })).json.followUps).toHaveLength(1);
  });
  it("the badge counts the owner's own items that are due", async () => {
    const id = await event();
    const mine = await call(addAction, { params: { id }, body: { text: "Mine", owner: { kind: "us" }, dueOn: "2020-01-01" } });
    await call(addAction, { params: { id }, body: { text: "Theirs", owner: { kind: "person", email: "dana@supplier.test" }, dueOn: "2020-01-01" } });
    await call(addAction, { params: { id }, body: { text: "Later", owner: { kind: "us" }, dueOn: "2099-01-01" } });
    expect((await navBadges(ACCOUNT, db)).meetingActions).toMatchObject({ count: 1 });
    expect((await call(changeAction, { method: "PATCH", params: { id: mine.json.id }, body: { done: true } })).status).toBe(200);
    expect((await navBadges(ACCOUNT, db)).meetingActions).toMatchObject({ count: 0 });
  });
  it("templates and settings are checked", async () => {
    expect((await call(createTemplate, { body: { name: "One", about: "", items: [] } })).status).toBe(400);
    expect((await call(createTemplate, { body: { name: "One", about: "", items: [{ text: "Point", minutes: 5 }] } })).status).toBe(200);
    expect((await call(settings, { body: { monthsBack: 99, skipPeople: [] } })).status).toBe(400);
    expect((await call(settings, { body: { monthsBack: 6, skipPeople: ["@acme.test", "nonsense"] } })).status).toBe(400);
    expect((await call(settings, { body: { monthsBack: 6, skipPeople: ["@Acme.test"] } })).status).toBe(200);
    expect(classifyRequest("PUT", "/api/meetings/settings").need).toBe("mailbox");
    expect(classifyRequest("POST", "/api/meetings/mtg_1/notes").need).toBe("act");
  });
});
