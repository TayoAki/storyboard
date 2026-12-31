import { createSandboxStore, listMailTabs, setSandboxHtml, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as stopAbsence } from "@/app/api/mail/absences/[id]/route";
import { POST as addAbsence } from "@/app/api/mail/absences/route";
import { GET as allMailboxes } from "@/app/api/mail/all/route";
import { POST as block } from "@/app/api/mail/blocked/route";
import { POST as addIdentity } from "@/app/api/mail/identities/route";
import { GET as formatted } from "@/app/api/mail/messages/[id]/formatted/route";
import { POST as change } from "@/app/api/mail/ops/route";
import { PUT as trust } from "@/app/api/mail/picture-senders/route";
import { GET as preferences, PUT as setPreferences } from "@/app/api/mail/preferences/route";
import { POST as addSignature } from "@/app/api/mail/signatures/route";
import { POST as snooze } from "@/app/api/mail/snoozes/route";
import { POST as addTab } from "@/app/api/mail/tabs/route";
import { POST as translate } from "@/app/api/mail/translations/route";
import { ACCOUNT, callThroughProxy, jobsOfType, OTHER, OTHER_USER, reset, setupDb } from "./helpers";

/** The second person owns OTHER and was invited to ACCOUNT. Every request goes through the proxy, as a browser's does. */
let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await mail("shared1", ACCOUNT);
  await mail("own1", OTHER);
});
afterAll(() => db.close());

async function mail(id: string, account: string) {
  await createSandboxStore(db, account).insert({
    id, threadId: `t_${id}`, kind: "inbound", fromName: null, fromEmail: "dana@acme.test", toEmail: "x@mycompany.test", subject: `About ${id}`, body: "Hello", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date(Date.now() - 60_000), headers: {}, cc: [],
  } as Parameters<ReturnType<typeof createSandboxStore>["insert"]>[0]);
}
const join = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
const lookAt = (account: string) => db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [account, OTHER_USER]);
const ask = (handler: Parameters<typeof callThroughProxy>[0], path: string, body?: unknown, method?: string, params?: Record<string, string>) => callThroughProxy(handler, { path: `/api/mail/${path}`, as: "other", body, method, params });

const ABSENCE = { name: "Away", firstDay: null, lastDay: null, body: "I am away.", audience: "everyone", dailyCap: 5 };
const SNOOZE = { threads: [{ threadId: "t_shared1", subject: "x" }], choice: "tomorrow" };
const changes = () => [
  ["ops", () => ask(change, "ops", { action: "archive", threadIds: ["t_shared1"] })],
  ["snooze", () => ask(snooze, "snoozes", SNOOZE)],
  ["tab", () => ask(addTab, "tabs", { name: "Mine", search: { from: ["acme.test"] } })],
  ["block", () => ask(block, "blocked", { email: "dana@acme.test" })],
  ["translate", () => ask(translate, "translations", { messageId: "shared1", language: "French" })],
  ["trust", () => ask(trust, "picture-senders", { email: "dana@acme.test", show: true }, "PUT")],
  ["signature", () => ask(addSignature, "signatures", { name: "S", body: "x", forNew: false, forReplies: false })],
  ["identity", () => ask(addIdentity, "identities", { email: "me@mycompany.test", name: "N", signatureId: null, isDefault: false })],
  ["absence", () => ask(addAbsence, "absences", ABSENCE)],
] as const;
const refused = async () => {
  const list: string[] = [];
  for (const [name, run] of changes()) {
    const { status, text } = await run();
    if (status === 403) list.push(name);
    else expect(status, `${name}: ${text}`).toBeLessThan(300);
  }
  return list;
};

describe("a person who owns one mailbox and only looks at another", () => {
  beforeEach(() => join("viewer"));

  it("sees both in the list of all mailboxes, whichever is selected", async () => {
    for (const selected of [ACCOUNT, OTHER]) {
      await lookAt(selected);
      for (const [box, thread] of [[ACCOUNT, "t_shared1"], [OTHER, "t_own1"]] as const) {
        const page = await callThroughProxy(allMailboxes, { path: `/api/mail/all?box=${box}`, as: "other" });
        expect(page.json.threads.map((row: { threadId: string }) => row.threadId), box).toEqual([thread]);
      }
    }
  });
  it("changes nothing in the one they look at", async () => {
    await lookAt(ACCOUNT);
    expect(await refused()).toEqual(changes().map(([name]) => name));
    for (const table of ["mailbox_batches", "mail_snoozes", "mail_tabs", "mail_translations", "mail_picture_senders", "mail_signatures", "mail_identities", "mail_absences", "jobs"]) expect(await db.query(`select 1 from ${table}`), table).toEqual([]);
  });
  it("and gets nowhere by keeping their own mailbox selected and naming the other's conversations", async () => {
    await lookAt(OTHER);
    await ask(change, "ops", { action: "archive", threadIds: ["t_shared1"] });
    await ask(snooze, "snoozes", SNOOZE);
    await ask(translate, "translations", { messageId: "shared1", language: "French" });
    // Whatever was written down is about their own mailbox, where that conversation does not exist.
    for (const table of ["mailbox_batches", "mail_snoozes", "mail_translations"]) expect(await db.query(`select 1 from ${table} where mail_account_id = $1`, [ACCOUNT]), table).toEqual([]);
    expect(await db.query("select archived from sandbox_messages where id = 'shared1'")).toEqual([{ archived: false }]);
    expect(await jobsOfType(db, "translate-message")).toEqual([]);
  });
  it("still works in their own", async () => {
    await lookAt(OTHER);
    expect((await ask(change, "ops", { action: "archive", threadIds: ["t_own1"] })).status).toBeLessThan(300);
    expect((await ask(addAbsence, "absences", ABSENCE)).status).toBeLessThan(300);
  });
  it("reads a formatted email", async () => {
    await setSandboxHtml(db, ACCOUNT, "shared1", "<p>Hi</p>");
    await lookAt(ACCOUNT);
    expect((await ask(formatted, "messages/shared1/formatted", undefined, "GET", { id: "shared1" })).json).toMatchObject({ formatted: true });
  });
});

describe("members and admins", () => {
  beforeEach(() => lookAt(ACCOUNT));
  it("a member works on mail, and the mailbox's own settings take an admin", async () => {
    await join("member");
    expect(await refused()).toEqual(["trust", "signature"]);
    expect(await listMailTabs(db, ACCOUNT)).toHaveLength(1);
  });
  it("a member who may not send sets up nothing that sends, nor whose name it goes under", async () => {
    await db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin') on conflict (mail_account_id) do update set send_by = 'admin'", [ACCOUNT]);
    await join("member");
    expect(await refused()).toEqual(["trust", "signature", "identity", "absence"]);
    await join("admin");
    // The tab and the absence are there already from before: only the four that were refused.
    for (const name of ["trust", "signature", "identity", "absence"]) expect((await changes().find((entry) => entry[0] === name)![1]()).status, name).toBeLessThan(300);
    const [{ id }] = await db.query("select id from mail_absences");
    await join("member");
    expect((await ask(stopAbsence, `absences/${id}`, undefined, "DELETE", { id })).status).toBe(403);
  });
});

it("reading preferences belong to the person: a viewer has their own, in every mailbox", async () => {
  await join("viewer");
  await lookAt(ACCOUNT);
  expect((await ask(setPreferences, "preferences", { textSize: 130, shortcuts: { archive: "y" } }, "PUT")).status).toBe(200);
  await lookAt(OTHER);
  expect((await ask(preferences, "preferences")).json.preferences).toMatchObject({ textSize: 130, shortcuts: { archive: "y" } });
  expect((await callThroughProxy(preferences, { path: "/api/mail/preferences" })).json.preferences).toMatchObject({ textSize: 100, shortcuts: {} });
});
