import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAccount, mailReaderFor, noteArrival, requestUndo, runUntilEmpty, type Db } from "@app/db";
import { connectedMailbox } from "@app/mail";
import { FakeGraph } from "../../../packages/mail/test/fake-graph";
import { ACCOUNT, OWNER, addRule, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

/** The whole way of an email in Outlook: the notice, the rule, the change in the mailbox, and taking it back. */
let db: Db;
let graph: FakeGraph;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  graph = new FakeGraph(OWNER);
  vi.stubGlobal("fetch", graph.fetch);
  await db.query("update mail_accounts set provider = 'composio_outlook', external_id = 'ca' where id = $1", [ACCOUNT]);
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => db.close());

const ENV = { COMPOSIO_API_KEY: "k" };
/** The stand-in knows one person, "u". */
const outlook = (account: Parameters<typeof connectedMailbox>[0]) => connectedMailbox({ ...account, user_id: "u" }, ENV);
async function drain(ruleId: string) {
  const engine = engineFor(db, fakePlanner({ classify: async () => ({ ruleId, confidence: 0.95, reason: "An invoice" }) }));
  await runUntilEmpty(db, handlersFor({ ...engine, providerFor: outlook }), { backoffSeconds: 0 });
}
const notice = (eventId: string, messageId: string) => noteArrival(db, { accountId: ACCOUNT, provider: "composio_outlook", eventId, messageId, payload: {} });

describe("an email arriving in Outlook", () => {
  it("is handled once, by the id that lasts, and the change can be undone", async () => {
    await addRule(db, { id: "bills", name: "Bills", instructions: "Invoices", trustLevel: "auto_reversible", actions: [{ type: "label", params: { label: "Bills" } }, { type: "archive", params: {} }] });
    const email = graph.add("lasting", { subject: "Invoice 7" });
    // Outlook finds the email under its changing id too, and answers with the lasting one.
    graph.intercept = (call) => (call.method === "GET" && call.path === "/me/messages/moves%3D" ? { status: 200, data: email } : null);
    await notice("evt_1", "moves=");
    await notice("evt_2", "moves="); // told again, as when it is moved back to the inbox
    await drain("bills");
    expect(email).toMatchObject({ categories: ["Bills"], parentFolderId: "folder-archive" });
    const decisions = await db.query("select id, message_id, status from decisions where mail_account_id = $1", [ACCOUNT]);
    expect(decisions).toMatchObject([{ message_id: "lasting", status: "applied" }]);
    for (const action of await db.query("select id from actions_log where decision_id = $1", [decisions[0].id])) await requestUndo(db, action.id);
    await drain("bills");
    expect(email).toMatchObject({ categories: [], parentFolderId: "folder-inbox" });
  });

  it("is left alone when the mailbox is no longer connected", async () => {
    graph.add("m");
    await db.query("update mail_accounts set status = 'disconnected' where id = $1", [ACCOUNT]);
    await notice("evt_1", "m");
    await drain("none");
    expect(graph.asked).toEqual([]);
  });

  it("shows on a screen that can only read", async () => {
    graph.add("m");
    const reader = mailReaderFor(db, { ...(await getAccount(db, ACCOUNT))!, user_id: "u" }, ENV);
    expect((await reader.listThreads({ view: "inbox" })).threads).toHaveLength(1);
    expect(reader).not.toHaveProperty("archive");
  });
});
