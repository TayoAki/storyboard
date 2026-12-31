import { bulkDecide, countToolProblems, createApiKey, deleteAccountData, exportAccountData, getToolCall, getWebhook, listServerKeys, proposeAction, setMayPropose, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as approvals from "@/app/api/approvals/[id]/route";
import * as decide from "@/app/api/tools/calls/[id]/decide/route";
import * as check from "@/app/api/tools/connections/[id]/check/route";
import * as connection from "@/app/api/tools/connections/[id]/route";
import * as connections from "@/app/api/tools/connections/route";
import * as tryTool from "@/app/api/tools/definitions/[id]/try/route";
import * as definition from "@/app/api/tools/definitions/[id]/route";
import * as prepare from "@/app/api/tools/prepare/route";
import * as sample from "@/app/api/tools/sample/route";
import * as serverKey from "@/app/api/tools/server/keys/[id]/route";
import * as step from "@/app/api/tools/steps/[id]/route";
import * as choices from "@/app/api/tools/steps/choices/route";
import * as steps from "@/app/api/tools/steps/route";
import * as resend from "@/app/api/tools/webhooks/deliveries/[id]/resend/route";
import * as webhookSecret from "@/app/api/tools/webhooks/[id]/secret/route";
import * as webhookTest from "@/app/api/tools/webhooks/[id]/test/route";
import * as webhook from "@/app/api/tools/webhooks/[id]/route";
import * as webhooks from "@/app/api/tools/webhooks/route";
import { navBadges } from "@/lib/nav-badges";
import { parseRule } from "@/lib/rule-schema";
import { ACCOUNT, OTHER, OWNER, actionRow, addAction, call, jobsOfType, reset, setupDb } from "./helpers";
import { toolFixtures } from "./tools-fixtures";

let db: Db;
let ids: Awaited<ReturnType<typeof toolFixtures>>;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); ids = await toolFixtures(db, ACCOUNT); });
afterAll(() => db.close());

describe("connections", () => {
  it("are saved after a check of the address, looked at by the worker, and never give the key back", async () => {
    const refused = await call(connections.POST, { body: { name: "Inside", url: "https://169.254.169.254/" } });
    expect(refused).toMatchObject({ status: 400, json: { field: "url" } });
    expect((await call(connections.POST, { body: { name: "X", url: "https://ok.example.com/", secret: "a b" } })).json).toMatchObject({ field: "secret" });
    expect((await call(connections.POST, { body: { name: "X", url: "https://ok.example.com/", evil: 1 } })).status).toBe(400);
    const secret = ["very", "secret", "value"].join("-");
    const made = await call(connections.POST, { body: { name: " My  board ", url: "https://Board.example.com/mcp", secret } });
    expect(made.status).toBe(200);
    expect((await jobsOfType(db, "tool-check")).at(-1)).toMatchObject({ payload: { accountId: ACCOUNT, connectionId: made.json.id } });
    expect((await call(connections.POST, { body: { name: "Again", url: "https://board.example.com/mcp" } })).json.error).toContain("already connected");
    const list = await call(connections.GET);
    expect(list.text).not.toContain(secret);
    expect(list.json.connections.find((entry: any) => entry.id === made.json.id)).toMatchObject({ name: "My board", url: "https://board.example.com/mcp", hasSecret: true, status: "checking" });
    expect((await call(connection.GET, { params: { id: made.json.id } })).text).not.toMatch(/secret_enc|very-secret/);
  });
  it("can be paused, checked again within a limit, and only removed when no rule uses them", async () => {
    const params = { id: ids.toolConnection };
    expect((await call(connection.PATCH, { method: "PATCH", params, body: { paused: true } })).status).toBe(200);
    expect((await call(connection.PATCH, { method: "PATCH", params, body: { url: "https://elsewhere.example.com/" } })).status).toBe(400); // the address is for good
    for (let n = 0; n < 40; n++) await call(check.POST, { method: "POST", params });
    expect((await call(check.POST, { method: "POST", params })).json.error).toContain("in one hour");
    await db.query("insert into rules (id, mail_account_id, name, actions) values ('r1', $1, 'Uses it', $2)", [ACCOUNT, JSON.stringify([{ type: "call_tool", params: { toolId: ids.toolStep } }])]);
    expect(await call(connection.DELETE, { method: "DELETE", params })).toMatchObject({ status: 409, json: { error: expect.stringContaining("“Uses it”") } });
    expect(await call(step.DELETE, { method: "DELETE", params: { id: ids.toolStep } })).toMatchObject({ status: 409 });
    await db.query("delete from rules");
    expect((await call(connection.DELETE, { method: "DELETE", params })).status).toBe(200);
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ connectionId: null, connectionName: "Private board" });
  });
});

describe("tools and steps", () => {
  it("are allowed by the description that was seen", async () => {
    const params = { id: ids.toolOther };
    const put = (body: object) => call(definition.PATCH, { method: "PATCH", params, body });
    expect((await put({ allowed: true })).status).toBe(400);
    expect((await put({ allowed: true, fingerprint: "older" })).json.error).toContain("changed this tool");
    expect((await call(tryTool.POST, { params, body: { values: { title: "x" } } })).json.error).toBe("Allow the tool first.");
    expect((await put({ allowed: true, fingerprint: "f-other" })).status).toBe(200);
    const tried = await call(tryTool.POST, { params, body: { values: { title: "x" } } });
    expect(tried.status).toBe(200);
    expect(await getToolCall(db, ACCOUNT, tried.json.id)).toMatchObject({ status: "waiting", argumentsText: '{"title":"x"}' });
    expect(await jobsOfType(db, "tool-call")).toHaveLength(0);
    await db.query("update tool_definitions set fingerprint = 'new' where id = $1", [ids.toolAllowed]);
    expect(await countToolProblems(db, ACCOUNT)).toBe(1);
    expect((await getToolCall(db, ACCOUNT, ids.toolCall))!.problem).toContain("has changed what it says"); // said before anyone presses Approve
    expect((await navBadges(ACCOUNT, db)).tools).toMatchObject({ count: 1 });
    expect((await navBadges(OTHER, db)).tools).toMatchObject({ count: 0 });
  });
  it("are checked when they are saved, and offered to the rule builder", async () => {
    const save = (body: object) => call(steps.POST, { body: { name: "New", toolId: ids.toolAllowed, values: { title: { source: "ai", text: "what they want" } }, ...body } });
    expect((await save({ values: {} })).json.problems).toEqual({ title: "The tool needs this." });
    expect((await save({ values: { title: { source: "body" } } })).status).toBe(400);
    expect((await save({ toolId: ids.toolOther })).json).toMatchObject({ field: "toolId" });
    expect((await save({ name: "private step" })).json).toMatchObject({ field: "name", error: "Another step has that name." });
    const made = await save({});
    expect(made.status).toBe(200);
    expect((await call(step.PUT, { method: "PUT", params: { id: made.json.id }, body: { name: "Newer", values: { title: { source: "fixed", text: "Hi" } } } })).status).toBe(200);
    expect((await call(choices.GET)).json.choices).toContainEqual({ value: made.json.id, label: "Newer (Private board)" });
    expect(parseRule({ name: "R", conditions: { subject: "x" }, actions: [{ type: "call_tool", params: { toolId: made.json.id } }] })).toMatchObject({ ok: true, rule: { actions: [{ type: "call_tool", params: { toolId: made.json.id } }] } });
    expect(parseRule({ name: "R", conditions: { subject: "x" }, actions: [{ type: "call_tool", params: { toolId: "{{which tool}}" } }] }).ok).toBe(false);
  });
});

describe("deciding", () => {
  it("needs the digest of what was shown, and sends the action on its way with it", async () => {
    const params = { id: ids.toolCall };
    const { digest } = (await getToolCall(db, ACCOUNT, ids.toolCall))!;
    expect((await call(decide.POST, { params, body: { decision: "approve" } })).status).toBe(400);
    expect((await call(decide.POST, { params, body: { decision: "approve", digest: "0" } })).status).toBe(400);
    expect((await actionRow(db, ids.toolAction)).status).toBe("awaiting_approval");
    // The general approval route cannot do it.
    const elsewhere = await call(approvals.POST, { params: { id: ids.toolAction }, body: { decision: "approve" } });
    expect(elsewhere.status).toBeGreaterThanOrEqual(400);
    expect(elsewhere.status).toBeLessThan(500);
    expect((await actionRow(db, ids.toolAction)).status).toBe("awaiting_approval");
    expect((await call(decide.POST, { params, body: { decision: "approve", digest } })).status).toBe(200);
    expect(await actionRow(db, ids.toolAction)).toMatchObject({ status: "pending", policy_reason: "Approved by user" });
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "approved", approvedBy: OWNER });
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
    expect((await call(decide.POST, { params, body: { decision: "approve", digest } })).status).toBe(400);
  });
  it("rejects both ways, and can ask for a missing call to be worked out", async () => {
    await bulkDecide(db, ACCOUNT, [{ id: ids.toolAction, decision: "reject" }]);
    expect((await getToolCall(db, ACCOUNT, ids.toolCall))!.status).toBe("rejected");
    const { digest } = (await getToolCall(db, ACCOUNT, ids.handToolCall))!;
    expect((await call(decide.POST, { params: { id: ids.handToolCall }, body: { decision: "reject", digest } })).status).toBe(200);
    expect(await jobsOfType(db, "tool-call")).toHaveLength(0);
    expect((await call(prepare.POST, { body: { actionId: ids.toolAction } })).status).toBe(404);
    expect((await call(prepare.POST, { as: "nobody", body: { actionId: ids.toolAction } })).status).toBe(401);
  });
});

describe("another person's things", () => {
  it("named in a body are answered like things that do not exist", async () => {
    const before = await db.query("select id, status from tool_calls order by id");
    const both = async (run: (id: string) => ReturnType<typeof call>, id: string) => {
      const [real, invented] = [await run(id), await run("invented")];
      expect(real.status).toBeGreaterThanOrEqual(400);
      expect([real.status, real.text]).toEqual([invented.status, invented.text]);
    };
    await both((actionId) => call(prepare.POST, { as: "other", body: { actionId } }), ids.toolAction);
    await both((toolId) => call(steps.POST, { as: "other", body: { name: "Mine", toolId, values: { title: { source: "subject" } } } }), ids.toolAllowed);
    for (const list of [connections.GET, steps.GET, choices.GET, webhooks.GET]) {
      expect((await call(list, { as: "other" })).text).not.toContain("Private");
      expect((await call(list)).text).toContain("Private");
      expect((await call(list, { as: "nobody" })).status).toBe(401);
    }
    expect(await db.query("select id, status from tool_calls order by id")).toEqual(before);
  });
});

describe("webhooks", () => {
  it("show the signing key once, and can be changed, tested and sent again", async () => {
    expect((await call(webhooks.POST, { body: { name: "X", url: "https://localhost/", events: ["action.done"] } })).json).toMatchObject({ field: "url" });
    expect((await call(webhooks.POST, { body: { name: "X", url: "https://x.example.com/", events: ["nope"] } })).json).toMatchObject({ field: "events" });
    const made = await call(webhooks.POST, { body: { name: "X", url: "https://x.example.com/", events: ["action.done"] } });
    expect(made.json.secret).toMatch(/^whsec_/);
    expect((await call(webhooks.GET)).text).not.toContain(made.json.secret);
    const params = { id: made.json.id };
    expect((await call(webhook.PATCH, { method: "PATCH", params, body: { events: [] } })).status).toBe(400);
    expect((await call(webhook.PATCH, { method: "PATCH", params, body: { name: "Y", paused: true } })).status).toBe(200);
    expect(await getWebhook(db, ACCOUNT, made.json.id)).toMatchObject({ name: "Y", status: "paused", pausedBy: "user" });
    const next = await call(webhookSecret.POST, { method: "POST", params });
    expect(next.json.secret).not.toBe(made.json.secret);
    expect((await call(webhookTest.POST, { method: "POST", params })).status).toBe(200);
    expect(await jobsOfType(db, "webhook-deliver")).toHaveLength(1);
    expect((await call(resend.POST, { method: "POST", params: { id: ids.webhookDelivery } })).status).toBe(200);
    expect((await call(resend.POST, { method: "POST", params: { id: ids.webhookDelivery } })).json.error).toContain("already on its way");
  });
});

it("export and “delete my data” cover every table, without the keys", async () => {
  await toolFixtures(db, OTHER, "Theirs");
  const tables = ["tool_connections", "tool_definitions", "tool_steps", "tool_calls", "webhooks", "webhook_deliveries", "webhook_attempts", "tool_server_keys", "tool_proposals"];
  for (const [account, delivery] of [[ACCOUNT, "whd_Private"], [OTHER, "whd_Theirs"]] as const) {
    const { key } = await createApiKey(db, account, { name: "Reads", scopes: ["read"] });
    await setMayPropose(db, account, key.id, true);
    const { decisionId } = await addAction(db, account, { status: "applied" });
    expect(await proposeAction(db, key, { decisionId, action: "star", why: "It matters." })).toMatchObject({ ok: true });
    await db.query("insert into webhook_attempts (delivery_id, mail_account_id, number, http_status, duration_ms) values ($1, $2, 1, 500, 5)", [delivery, account]);
  }
  const mine = (await exportAccountData(db, ACCOUNT))!;
  for (const table of tables) expect(mine.tables[table]?.length, table).toBeGreaterThan(0);
  expect(JSON.stringify(mine)).not.toContain("Theirs");
  for (const row of [...mine.tables.webhooks!, ...mine.tables.tool_connections!]) expect([null, "[not exported]"]).toContain(row.secret_enc);
  const theirs = async () => { const { exportedAt: _at, ...rest } = (await exportAccountData(db, OTHER))!; return JSON.stringify(rest); };
  const before = await theirs();
  await deleteAccountData(db, ACCOUNT);
  for (const table of tables) expect(await db.query(`select 1 from ${table} where mail_account_id = $1`, [ACCOUNT]), table).toEqual([]);
  expect(await theirs()).toBe(before);
});

describe("the tool server's keys and the sample data", () => {
  it("lets a key propose only when it reads and cannot approve", async () => {
    const make = async (scopes: any[]) => (await createApiKey(db, ACCOUNT, { name: scopes.join(), scopes })).key.id;
    const [reads, approves, writes] = [await make(["read"]), await make(["read", "review:write"]), await make(["rules:write"])];
    const set = (id: string, mayPropose: boolean) => call(serverKey.PATCH, { method: "PATCH", params: { id }, body: { mayPropose } });
    expect((await set(reads, true)).status).toBe(200);
    expect((await set(approves, true)).json.error).toContain("nobody should approve their own");
    expect((await set(writes, true)).json.error).toBe("It cannot read.");
    expect((await listServerKeys(db, ACCOUNT)).filter((entry) => entry.mayPropose).map((entry) => entry.key.id)).toEqual([reads]);
  });
  it("fills a sandbox mailbox once, marks every row, and takes it all away again", async () => {
    expect((await call(sample.POST, { method: "POST", as: "other" })).status).toBe(200);
    expect((await call(sample.POST, { method: "POST", as: "other" })).status).toBe(409);
    const [waiting] = await db.query("select * from tool_calls where mail_account_id = $1 and status = 'waiting' and sample", [OTHER]);
    expect((await call(decide.POST, { as: "other", params: { id: waiting.id }, body: { decision: "approve", digest: waiting.digest } })).json.error).toContain("sample data");
    expect(await db.query("select 1 from tool_connections where mail_account_id = $1 and not sample", [OTHER])).toEqual([]);
    expect((await call(sample.DELETE, { method: "DELETE", as: "other" })).status).toBe(200);
    for (const table of ["tool_connections", "tool_calls", "tool_steps", "webhooks", "webhook_deliveries", "webhook_attempts"]) expect(await db.query(`select 1 from ${table} where mail_account_id = $1`, [OTHER]), table).toEqual([]);
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).not.toBeNull();
    await db.query("update mail_accounts set provider = 'composio' where id = $1", [ACCOUNT]);
    expect((await call(sample.POST, { method: "POST" })).status).toBe(409);
  });
});
