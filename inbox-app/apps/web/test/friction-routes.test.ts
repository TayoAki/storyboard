import { recordSenderMessage, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as correct from "@/app/api/decisions/[id]/correct/route";
import * as unsubscribe from "@/app/api/senders/unsubscribe/route";
import { correctionPlan } from "@/components/activity/WrongChoice";
import { ACCOUNT, addAction, addRule, call, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("unsubscribing and correcting through the web", () => {
  it("queues the worker for the mailbox's own senders only", async () => {
    await recordSenderMessage(db, { accountId: ACCOUNT, messageId: "m1", from: { email: "news@a.test" }, receivedAt: new Date(), unsubscribeUrl: "https://a.test/u", oneClick: true, matched: false, archived: false, neededApproval: false });
    const [{ id }] = await db.query<{ id: string }>("select id from senders") as [{ id: string }];
    expect((await call(unsubscribe.POST, { body: { ids: [] } })).status).toBe(400);
    expect((await call(unsubscribe.POST, { as: "other", body: { ids: [id] } })).status).toBe(404);
    expect((await call(unsubscribe.POST, { body: { ids: [id] } })).json).toMatchObject({ ok: true, asked: [id], needYou: [], stopped: [] });
    expect(await jobsOfType(db, "unsubscribe-sender")).toHaveLength(1);
  });

  it("offers the rules to choose from and starts the correction", async () => {
    const { decisionId } = await addAction(db, ACCOUNT);
    const ruleId = await addRule(db, ACCOUNT, "Bills", {});
    const params = { id: decisionId };
    expect((await call(correct.GET, { params })).json.rules).toContainEqual(expect.objectContaining({ id: ruleId, name: "Bills" }));
    expect((await call(correct.GET, { as: "other", params })).status).toBe(404);
    expect((await call(correct.POST, { params, body: { ruleId, reach: "all" } })).status).toBe(400);
    expect((await call(correct.POST, { as: "other", params, body: { ruleId, reach: "once" } })).status).toBe(404);
    expect((await call(correct.POST, { params, body: { ruleId, reach: "sender" } })).json).toMatchObject({ ok: true, always: "Bills" });
    expect(await jobsOfType(db, "correct-decision")).toHaveLength(1);
  });

  it("says what will change before it does", () => {
    const options = { subject: "Sale", from: "a@b.test", domain: "b.test", used: [{ id: "1", name: "Promos" }], rules: [{ id: "1", name: "Promos", actions: [] }, { id: "2", name: "Bills", actions: [] }] };
    expect(correctionPlan(options, "2", "domain")).toBe("The app will take back what “Promos” did and use “Bills” for this email. From now on, “Bills” always takes email from everyone at b.test, and “Promos” never does.");
    expect(correctionPlan(options, "-", "sender")).toBe("The app will take back what “Promos” did. From now on, “Promos” never takes email from a@b.test.");
    expect(correctionPlan(options, "-", "once")).toBe("The app will take back what “Promos” did. Your rules stay as they are.");
    expect(correctionPlan({ ...options, used: [] }, "2", "once")).toBe("The app will use “Bills” for this email. Your rules stay as they are.");
  });
});
