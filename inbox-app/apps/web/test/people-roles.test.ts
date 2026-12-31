import { createContact, createSequence, enrollPeople, setSequenceStatus, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as exportLeads from "@/app/api/leads/export/route";
import * as unblock from "@/app/api/people/do-not-contact/[id]/route";
import * as exportPeople from "@/app/api/people/export/route";
import * as importPeople from "@/app/api/people/import/route";
import * as people from "@/app/api/people/route";
import * as pause from "@/app/api/sequences/[id]/pause/route";
import * as enroll from "@/app/api/sequences/[id]/people/route";
import * as sequence from "@/app/api/sequences/[id]/route";
import * as decide from "@/app/api/sequences/people/[id]/route";
import * as takeOut from "@/app/api/sequences/people/[id]/stop/route";
import * as sequences from "@/app/api/sequences/route";
import { ACCOUNT, callThroughProxy, OTHER_USER, reset, setupDb, USER } from "./helpers";

vi.mock("next/headers", async (original) => ({ ...(await original<typeof import("next/headers")>()), headers: vi.fn(), cookies: vi.fn() }));

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await join("member");
  await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
});
afterAll(() => db.close());

const join = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
const onlyAdminsSend = () => db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin') on conflict (mail_account_id) do update set send_by = 'admin'", [ACCOUNT]);
const SEQUENCE = { name: "After an enquiry", autoSend: true, dailyCap: 5, sendDays: [1, 2, 3], sendFrom: "09:00", sendUntil: "17:00", closingLine: "Reply “stop” and I will not write again.", enrollRuleId: null, steps: [{ waitHours: 24, mode: "send" as const, subject: "Hello", body: "Hi" }] };

async function running() {
  const id = await createSequence(db, ACCOUNT, SEQUENCE, USER);
  await setSequenceStatus(db, ACCOUNT, id, "active", USER);
  const contactId = await createContact(db, ACCOUNT, { name: "Ann", emails: ["ann@acme.test"] });
  const spare = await createContact(db, ACCOUNT, { name: "Ben", emails: ["ben@acme.test"] });
  const { started: [enrollmentId] } = await enrollPeople(db, ACCOUNT, id, [{ contactId }], { userId: USER });
  return { id, spare, enrollmentId: enrollmentId! };
}
/** Everything that starts, changes or goes on with something that may send. */
const sending = ({ id, spare, enrollmentId }: Awaited<ReturnType<typeof running>>) => [
  ["create", sequences.POST, { path: "/api/sequences", method: "POST", body: { ...SEQUENCE, name: "Mine" } }],
  ["edit", sequence.PUT, { path: `/api/sequences/${id}`, method: "PUT", params: { id }, body: { ...SEQUENCE, name: "Changed" } }],
  ["switch on", sequence.PATCH, { path: `/api/sequences/${id}`, method: "PATCH", params: { id }, body: { status: "active" } }],
  ["put somebody in", enroll.POST, { path: `/api/sequences/${id}/people`, method: "POST", params: { id }, body: { people: [{ contactId: spare }] } }],
  ["go on after a problem", decide.POST, { path: `/api/sequences/people/${enrollmentId}`, method: "POST", params: { id: enrollmentId }, body: { do: "try_again" } }],
] as const;

it("where only admins send, a member cannot send through a sequence", async () => {
  const made = await running();
  await onlyAdminsSend();
  const before = await db.query("select id, name, status, version, responsible_user_id from sequences");
  for (const [what, handler, request] of sending(made)) expect(await callThroughProxy(handler as never, { ...request, as: "other" } as never), what).toMatchObject({ status: 403, json: { error: "Only the owner and admins can send email from this mailbox." } });
  expect(await db.query("select id, name, status, version, responsible_user_id from sequences")).toEqual(before);
  expect(await db.query("select 1 from sequence_enrollments")).toHaveLength(1);
});

it("but may always stop one: pause it, or take somebody out", async () => {
  const { id, enrollmentId } = await running();
  await onlyAdminsSend();
  expect((await callThroughProxy(takeOut.POST as never, { path: `/api/sequences/people/${enrollmentId}/stop`, method: "POST", as: "other", params: { id: enrollmentId } } as never)).status).toBe(200);
  expect((await callThroughProxy(pause.POST as never, { path: `/api/sequences/${id}/pause`, method: "POST", as: "other", params: { id } } as never)).status).toBe(200);
  // Whoever paused it does not become the one who answers for it.
  expect(await db.query("select status, responsible_user_id from sequences")).toEqual([{ status: "paused", responsible_user_id: USER }]);
  await join("viewer");
  expect((await callThroughProxy(pause.POST as never, { path: `/api/sequences/${id}/pause`, method: "POST", as: "other", params: { id } } as never)).status).toBe(403);
});

it("a member who may send can, and is remembered as the one who did", async () => {
  const made = await running();
  await setSequenceStatus(db, ACCOUNT, made.id, "paused", USER);
  for (const [what, handler, request] of sending(made).slice(0, 4)) expect((await callThroughProxy(handler as never, { ...request, as: "other" } as never)).status, what).toBe(200);
  expect(await db.query("select distinct responsible_user_id from sequences")).toEqual([{ responsible_user_id: OTHER_USER }]);
  expect(await db.query("select distinct started_by from sequence_enrollments")).toEqual([{ started_by: OTHER_USER }]);
});

it("everybody at once, in or out, is for admins; one person at a time is for members", async () => {
  const id = "invented";
  const requests = [[exportPeople.GET, "/api/people/export", "GET"], [exportLeads.GET, "/api/leads/export", "GET"], [importPeople.POST, "/api/people/import", "POST"]] as const;
  for (const [handler, path, method] of requests) expect((await callThroughProxy(handler as never, { path, method, as: "other" } as never)).status, path).toBe(403);
  expect((await callThroughProxy(people.POST as never, { path: "/api/people", method: "POST", as: "other", body: { name: "Cleo", emails: ["cleo@acme.test"] } } as never)).status).toBe(200);
  await onlyAdminsSend();
  expect((await callThroughProxy(unblock.DELETE as never, { path: `/api/people/do-not-contact/${id}`, method: "DELETE", as: "other", params: { id } } as never)).status).toBe(403);
  await join("admin");
  for (const [handler, path] of requests.slice(0, 2)) expect((await callThroughProxy(handler as never, { path, method: "GET", as: "other" } as never)).status, path).toBe(200);
});
