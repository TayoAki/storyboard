import { listDigestDefinitions, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE, PATCH, PUT } from "@/app/api/digest/[id]/route";
import { POST as sendNow } from "@/app/api/digest/[id]/send-now/route";
import { GET, POST } from "@/app/api/digest/route";
import { ACCOUNT, addRule, call, jobsOfType, OTHER, OWNER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const VALID = { name: "Morning", enabled: true, sendTime: "08:00", weekdays: [1, 2, 3, 4, 5], timezone: "Europe/Berlin", sections: ["items", "handled"], sendWhenEmpty: false, ruleScope: "all", ruleIds: [] as string[] };

describe("digest routes", () => {
  it("refuse settings that make no sense, and any attempt to name a recipient", async () => {
    const bad = [{}, { ...VALID, name: " " }, { ...VALID, sendTime: "25:00" }, { ...VALID, weekdays: [] }, { ...VALID, weekdays: [7] }, { ...VALID, timezone: "Mars/Olympus" }, { ...VALID, sections: [] }, { ...VALID, ruleScope: "chosen" }, { ...VALID, recipient: "attacker@evil.test" }];
    for (const body of bad) expect((await call(POST, { body })).status, JSON.stringify(body)).toBe(400);
    expect(await listDigestDefinitions(db, ACCOUNT)).toEqual([]);
  });

  it("create, change, switch off and delete one, with its job kept in step", async () => {
    const mine = await addRule(db, ACCOUNT, "Mine");
    const theirs = await addRule(db, OTHER, "Theirs");
    const made = await call(POST, { body: { ...VALID, ruleScope: "chosen", ruleIds: [mine, theirs] } });
    expect(made.status).toBe(200);
    const id = made.json.id;
    expect((await call(GET)).json).toMatchObject({ recipient: OWNER, digests: [{ id, name: "Morning", ruleIds: [mine], next: { runAt: made.json.next.runAt } }] });
    expect((await call(POST, { body: { ...VALID, name: "morning" } })).status).toBe(409);
    expect(await jobsOfType(db, "send-digest")).toHaveLength(1);

    const params = { id };
    expect((await call(PUT, { method: "PUT", params, body: { ...VALID, name: "Evening", sendTime: "19:00" } })).status).toBe(200);
    expect(await listDigestDefinitions(db, ACCOUNT)).toMatchObject([{ name: "Evening", sendTime: "19:00", ruleScope: "all", ruleIds: [] }]);
    expect((await call(PATCH, { method: "PATCH", params, body: { enabled: false } })).json).toEqual({ ok: true, next: null });
    expect(await jobsOfType(db, "send-digest")).toHaveLength(0);
    expect((await call(PATCH, { method: "PATCH", params, body: { enabled: "no" } })).status).toBe(400);
    expect((await call(DELETE, { method: "DELETE", params })).status).toBe(200);
    expect((await call(DELETE, { method: "DELETE", params })).status).toBe(404);
  });

  it("queue one test at a time to the owner, whatever the body says", async () => {
    const { json } = await call(POST, { body: VALID });
    const sent = await call(sendNow, { params: { id: json.id }, body: { recipient: "attacker@evil.test" } });
    expect(sent.json).toMatchObject({ ok: true, recipient: OWNER });
    expect((await jobsOfType(db, "send-test-digest"))[0].payload).toEqual({ accountId: ACCOUNT, runId: sent.json.id });
    expect((await call(sendNow, { params: { id: json.id }, body: {} })).status).toBe(409);
  });
});
