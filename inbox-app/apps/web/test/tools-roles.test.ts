import { addApprovalRule, createApiKey, getToolCall, listServerKeys, memberAccess, setMayPropose, withActor, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as approvals from "@/app/api/approvals/[id]/route";
import * as mcp from "@/app/api/mcp/route";
import * as decide from "@/app/api/tools/calls/[id]/decide/route";
import * as connections from "@/app/api/tools/connections/route";
import * as tryTool from "@/app/api/tools/definitions/[id]/try/route";
import * as definition from "@/app/api/tools/definitions/[id]/route";
import * as serverKey from "@/app/api/tools/server/keys/[id]/route";
import * as step from "@/app/api/tools/steps/[id]/route";
import * as webhooks from "@/app/api/tools/webhooks/route";
import { classifyRequest } from "@/lib/auth/access";
import { ACCOUNT, OTHER_USER, USER, actionRow, addAction, callThroughProxy, jobsOfType, reset, setupDb } from "./helpers";
import { toolFixtures } from "./tools-fixtures";

/** Who in a team may do what with connected tools. */
let db: Db;
let ids: Awaited<ReturnType<typeof toolFixtures>>;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); ids = await toolFixtures(db, ACCOUNT); });
afterAll(() => db.close());

const join = async (role: string) => {
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
  await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
};
const onlyAdmins = (what: "send_by" | "rules_by") => db.query(`insert into team_settings (mail_account_id, ${what}) values ($1, 'admin')`, [ACCOUNT]);
type Person = "web" | "other";
const send = (as: Person, module: object, method: string, path: string, body?: object, id?: string) => callThroughProxy((module as any)[method], { path: `/api/tools${path}`, method, as, body, params: id ? { id } : undefined });
const decision = async (as: Person, id: string, verdict = "approve") => send(as, decide, "POST", `/calls/${id}/decide`, { decision: verdict, digest: (await getToolCall(db, ACCOUNT, id))!.digest }, id);

describe("roles", () => {
  it("every route has the need that fits it", () => {
    const need = (method: string, path: string) => classifyRequest(method, `/api/tools/${path}`);
    for (const [method, path] of [["POST", "connections"], ["PATCH", "connections/x"], ["DELETE", "connections/x"], ["POST", "connections/x/check"], ["PATCH", "definitions/x"], ["POST", "webhooks"], ["PATCH", "webhooks/x"], ["DELETE", "webhooks/x"], ["POST", "webhooks/x/secret"], ["POST", "webhooks/x/test"], ["POST", "webhooks/deliveries/x/resend"], ["POST", "sample"], ["DELETE", "sample"]] as const) expect(need(method, path), `${method} ${path}`).toMatchObject({ need: "mailbox", listed: true });
    for (const path of ["definitions/x/try", "calls/x/decide"]) expect(need("POST", path)).toMatchObject({ need: "send", listed: true });
    for (const [method, path] of [["POST", "steps"], ["PUT", "steps/x"], ["DELETE", "steps/x"]] as const) expect(need(method, path)).toMatchObject({ need: "rules", listed: true });
    expect(need("PATCH", "server/keys/x")).toMatchObject({ need: "act", listed: true });
  });

  it("a member works with tools but does not connect them; a viewer only looks", async () => {
    await join("member");
    expect((await send("other", connections, "POST", "/connections", { name: "Mine", url: "https://mine.example.com/" })).status).toBe(403);
    expect((await send("other", webhooks, "POST", "/webhooks", { name: "Mine", url: "https://mine.example.com/", events: ["action.done"] })).status).toBe(403);
    expect((await send("other", definition, "PATCH", `/definitions/${ids.toolOther}`, { allowed: true, fingerprint: "f-other" }, ids.toolOther)).status).toBe(403);
    expect((await send("other", tryTool, "POST", `/definitions/${ids.toolAllowed}/try`, { values: { title: "x" } }, ids.toolAllowed)).status).toBe(200);
    expect((await decision("other", ids.toolCall)).status).toBe(200);
    expect(await actionRow(db, ids.toolAction)).toMatchObject({ status: "pending" });
    await join("viewer");
    expect((await decision("other", ids.handToolCall)).status).toBe(403);
    expect((await send("other", connections, "GET", "/connections")).status).toBe(200);
  });

  it("where only admins send, a member neither tries a tool nor approves a call, by any way in", async () => {
    await onlyAdmins("send_by");
    await join("member");
    expect((await send("other", tryTool, "POST", `/definitions/${ids.toolAllowed}/try`, { values: { title: "x" } }, ids.toolAllowed)).status).toBe(403);
    for (const id of [ids.toolCall, ids.handToolCall]) {
      const refused = await decision("other", id);
      expect([refused.status, refused.json.error]).toEqual([403, expect.stringContaining("Only the owner and admins can send")]);
      // The same without the door in front of it.
      const { decideToolCall } = await import("@app/db");
      const digest = (await getToolCall(db, ACCOUNT, id))!.digest;
      const member = (await memberAccess(db, OTHER_USER, ACCOUNT))!;
      expect(await withActor(member, () => decideToolCall(db, ACCOUNT, id, { decision: "approve", digest, by: "them" }))).toMatchObject({ ok: false });
      expect(await getToolCall(db, ACCOUNT, id)).toMatchObject({ status: "waiting" });
    }
    expect(await jobsOfType(db, "tool-call")).toHaveLength(0);
    // Stopping one is always allowed to those who may decide.
    expect((await callThroughProxy(approvals.POST, { path: `/api/approvals/${ids.toolAction}`, as: "other", body: { decision: "reject" }, params: { id: ids.toolAction } })).status).toBe(200);
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "rejected" });
  });

  it("where only admins change rules, or a rule is locked, its step stays as it is", async () => {
    await join("member");
    const edit = () => send("other", step, "PUT", `/steps/${ids.toolStep}`, { name: "Changed", values: { title: { source: "sender" } } }, ids.toolStep);
    await db.query("insert into rules (id, mail_account_id, name, actions) values ('r_locked', $1, 'Locked', $2)", [ACCOUNT, JSON.stringify([{ type: "call_tool", params: { toolId: ids.toolStep } }])]);
    await db.query("insert into team_rule_locks (rule_id, mail_account_id, locked_by) values ('r_locked', $1, $2)", [ACCOUNT, USER]);
    expect(await edit()).toMatchObject({ status: 403, json: { error: expect.stringContaining("locked this rule") } });
    await db.query("delete from team_rule_locks");
    expect((await edit()).status).toBe(200);
    await onlyAdmins("rules_by");
    expect((await edit()).status).toBe(403);
  });
});

describe("two people have to approve", () => {
  const two = () => addApprovalRule(db, ACCOUNT, { ruleId: null, covers: "sends", approverId: null, approverRole: "member", needed: 2 });

  it("each reads the call itself; the first approval is kept and nothing goes out before the second", async () => {
    await join("member");
    expect(await two()).toMatchObject({ ok: true });
    const first = await decision("other", ids.toolCall);
    expect(first).toMatchObject({ status: 200, json: { ok: true, needsSecond: expect.stringContaining("One more person") } });
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "waiting", approvedFirst: [expect.any(String)] });
    expect(await actionRow(db, ids.toolAction)).toMatchObject({ status: "awaiting_approval" });
    // The same person twice is still one person.
    expect((await decision("other", ids.toolCall)).json.needsSecond).toBeTruthy();
    expect(await jobsOfType(db, "execute-action")).toHaveLength(0);
    expect((await decision("web", ids.toolCall)).json).toEqual({ ok: true });
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "approved", approvedFirst: [] });
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
  });

  it("the general review queue cannot give the first approval either", async () => {
    await join("member");
    await two();
    const general = await callThroughProxy(approvals.POST, { path: `/api/approvals/${ids.toolAction}`, as: "other", body: { decision: "approve" }, params: { id: ids.toolAction } });
    expect(general.status).toBeGreaterThanOrEqual(400);
    expect(await db.query("select 1 from team_approvals where action_id = $1", [ids.toolAction])).toHaveLength(0);
    expect((await decision("web", ids.toolCall)).json.needsSecond).toBeTruthy();
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "waiting" });
  });

  it("a rule that names admins refuses a member and keeps the call waiting", async () => {
    await join("member");
    await addApprovalRule(db, ACCOUNT, { ruleId: null, covers: "all", approverId: null, approverRole: "admin", needed: 1 });
    expect((await decision("other", ids.toolCall)).json.error).toContain("has to be approved by");
    expect(await getToolCall(db, ACCOUNT, ids.toolCall)).toMatchObject({ status: "waiting" });
  });
});

describe("the tool server gives a key what its maker may do now", () => {
  const makeKey = async (scopes: any[] = ["read"]) => {
    const maker = (await memberAccess(db, OTHER_USER, ACCOUNT))!;
    return withActor(maker, () => createApiKey(db, ACCOUNT, { name: "Theirs", scopes }));
  };
  const rpc = (token: string, method: string, params?: object) => callThroughProxy(mcp.POST, { path: "/api/mcp", method: "POST", as: "nobody", sameSite: false, headers: { authorization: `Bearer ${token}` }, body: { jsonrpc: "2.0", id: 1, method, params } });
  const names = async (token: string) => (await rpc(token, "tools/list")).json.result.tools.map((tool: any) => tool.name);

  it("a demoted maker's key stops proposing at once, and a removed maker's key stops working", async () => {
    await join("member");
    const { token, key } = await makeKey();
    expect((await send("other", serverKey, "PATCH", `/server/keys/${key.id}`, { mayPropose: true }, key.id)).status).toBe(200);
    expect(await names(token)).toContain("propose_action");
    const { decisionId } = await addAction(db, ACCOUNT, { type: "archive", tier: 1, params: {} });
    const propose = () => rpc(token, "tools/call", { name: "propose_action", arguments: { decision_id: decisionId, action: "star", why: "Looks important" } });
    expect((await propose()).json.result).toMatchObject({ isError: false });
    await join("viewer");
    expect(await names(token)).not.toContain("propose_action");
    expect(await names(token)).toContain("list_activity");
    expect((await propose()).json.error.message).toContain("no more than the person who made it");
    expect(await db.query("select 1 from tool_proposals")).toHaveLength(1);
    expect((await listServerKeys(db, ACCOUNT)).find((entry) => entry.key.id === key.id)).toMatchObject({ mayPropose: false, whyNot: expect.stringContaining("only look") });
    await db.query("delete from mailbox_members where user_id = $1", [OTHER_USER]);
    expect((await rpc(token, "tools/list")).status).toBe(401);
  });

  it("a key that may approve never proposes, not even while its maker's role hides that", async () => {
    await join("member");
    const { token, key } = await makeKey(["read", "review:write"]);
    await db.query("insert into tool_server_keys (key_id, mail_account_id, may_propose) values ($1, $2, true)", [key.id, ACCOUNT]);
    expect(await names(token)).not.toContain("propose_action");
    await join("viewer");
    expect(await names(token)).not.toContain("propose_action");
  });

  it("only the maker or an admin lets a key propose", async () => {
    await join("member");
    const refused = await send("other", serverKey, "PATCH", `/server/keys/${ids.toolKey}`, { mayPropose: true }, ids.toolKey);
    expect([refused.status, refused.json.error]).toEqual([400, expect.stringContaining("Somebody else made that key")]);
    const { key } = await makeKey();
    expect(await setMayPropose(db, ACCOUNT, key.id, true)).toEqual({ ok: true });
    expect((await send("web", serverKey, "PATCH", `/server/keys/${key.id}`, { mayPropose: false }, key.id)).status).toBe(200);
  });
});
