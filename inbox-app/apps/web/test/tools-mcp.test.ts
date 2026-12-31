import { createApiKey, listServerRequests, PROPOSALS_WAITING, revokeApiKey, setMayPropose, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as mcp from "@/app/api/mcp/route";
import * as approvals from "@/app/api/approvals/[id]/route";
import { ACCOUNT, OTHER, actionRow, addAction, addRule, call, callThroughProxy, reset, setupDb, type ProxyCallOptions } from "./helpers";

/** The protocol's server side, reached the way another program would: through the proxy, with a key and no session. */
const VERSION = "2026-07-28";
const META = "io.modelcontextprotocol/";
let db: Db;
let key: string;
let keyId: string;
beforeAll(async () => void (db = await setupDb()));
beforeEach(async () => { await reset(db); ({ token: key, key: { id: keyId } } = await makeKey()); });
afterAll(() => db.close());

async function makeKey(scopes: any[] = ["read"], account = ACCOUNT) {
  return createApiKey(db, account, { name: "Desk helper", scopes });
}
const post = (options: Partial<ProxyCallOptions>) => callThroughProxy(mcp.POST, { path: "/api/mcp", as: "nobody", sameSite: false, method: "POST", ...options });
const bearer = (value = key) => ({ authorization: `Bearer ${value}` });
/** The current version: every request says everything about itself. */
const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, value = key) =>
  post({
    headers: { ...bearer(value), "mcp-protocol-version": VERSION, "mcp-method": method, ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}), ...headers },
    body: { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { [`${META}protocolVersion`]: VERSION, [`${META}clientInfo`]: { name: "t", version: "1" }, [`${META}clientCapabilities`]: {} } } },
  });
const use = (name: string, args: Record<string, unknown> = {}, value = key) => modern("tools/call", { name, arguments: args }, {}, value);
const older = (method: string, params: Record<string, unknown> = {}, headers = {}) => post({ headers: { ...bearer(), ...headers }, body: { jsonrpc: "2.0", id: 7, method, params } });

describe("who gets in", () => {
  it("only a working key: no session, no web page, nothing but POST", async () => {
    const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    for (const headers of [{}, { authorization: "Bearer nope" }, { authorization: `Basic ${key}` }, { "x-api-key": key }]) {
      const answer = await post({ headers: headers as Record<string, string>, body });
      expect(answer.status).toBe(401);
      expect(answer.headers.get("www-authenticate")).toContain("Bearer");
    }
    expect((await post({ as: "web", body })).status).toBe(401); // signed in, no key
    expect((await post({ headers: { ...bearer(), origin: "https://evil.example.com" }, body })).status).toBe(403);
    const expired = await makeKey(["read"], ACCOUNT);
    await db.query("update api_keys set expires_at = now() - interval '1 minute' where id = $1", [expired.key.id]);
    expect((await post({ headers: bearer(expired.token), body })).json.error.message).toContain("expired");
    await revokeApiKey(db, ACCOUNT, keyId);
    expect((await post({ headers: bearer(), body })).json.error.message).toContain("revoked");
    expect((await call(mcp.GET)).status).toBe(405);
    expect((await call(mcp.DELETE, { method: "DELETE" })).headers.get("allow")).toBe("POST");
  });
  it("within the key's limit, and with a body of a sensible size and kind", async () => {
    expect((await post({ headers: { ...bearer(), "content-type": "text/plain" }, raw: "{}" })).status).toBe(415);
    expect((await post({ headers: bearer(), raw: JSON.stringify({ pad: "x".repeat(70_000) }) })).status).toBe(413);
    expect((await post({ headers: bearer(), raw: "{nope" })).json.error.code).toBe(-32700);
    expect((await post({ headers: bearer(), raw: "[]" })).json.error.code).toBe(-32600);
    expect((await post({ headers: bearer(), body: { jsonrpc: "2.0", method: "notifications/initialized" } }))).toMatchObject({ status: 202, text: "" });
    await db.query("update api_rate_windows set count = 100000 where key_id = $1", [keyId]);
    const over = await modern("tools/list");
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("the current version", () => {
  it("describes itself and its tools", async () => {
    expect((await modern("server/discover")).json.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining([VERSION, "2025-11-25"]), capabilities: { tools: {} }, cacheScope: "private" });
    const { tools } = (await modern("tools/list")).json.result;
    expect(tools.map((tool: any) => tool.name)).toEqual(["list_activity", "get_activity", "list_waiting", "list_scheduled", "list_rules", "get_insights"]);
    for (const tool of tools) expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect(await modern("resources/list")).toMatchObject({ status: 404, json: { id: 1, error: { code: -32601 } } });
  });
  it("refuses headers that do not say what the body says", async () => {
    const wrong: Record<string, string>[] = [{ "mcp-method": "tools/list" }, { "mcp-name": "list_rules" }, { "mcp-protocol-version": "2025-06-18" }];
    for (const headers of wrong) {
      expect(await modern("tools/call", { name: "list_activity", arguments: {} }, headers)).toMatchObject({ status: 400, json: { error: { code: -32020 } } });
    }
    expect((await modern("tools/call", { name: "list_rules" }, { "mcp-name": `=?base64?${Buffer.from("list_rules").toString("base64")}?=` })).status).toBe(200);
    expect((await older("tools/list", {}, { "mcp-protocol-version": "2031-01-01" })).json.error).toMatchObject({ code: -32022, data: { supported: expect.arrayContaining([VERSION]), requested: "2031-01-01" } });
  });
});

it("the versions before it work with their greeting", async () => {
  const hello = await older("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  expect(hello.json).toMatchObject({ id: 7, result: { protocolVersion: "2025-06-18", serverInfo: { name: "inbox-app" } } });
  expect((await older("initialize", { protocolVersion: "1999-01-01" })).json.result.protocolVersion).toBe("2025-11-25");
  expect((await older("ping", {}, { "mcp-protocol-version": "2025-06-18" })).json.result).toEqual({});
  const answer = await older("tools/call", { name: "list_rules", arguments: {} }, { "mcp-protocol-version": "2025-06-18" });
  expect(answer.json.result).toEqual({ content: [{ type: "text", text: '{"rules":[]}' }], structuredContent: { rules: [] }, isError: false });
});

describe("reading", () => {
  it("shows the key's own mailbox and nothing else, and logs which tool without the words", async () => {
    await addRule(db, ACCOUNT, "Private rule");
    const mine = await addAction(db, ACCOUNT);
    const theirs = await makeKey(["read"], OTHER);
    expect((await use("list_activity")).json.result.structuredContent).toMatchObject({ total: 1, emails: [{ id: mine.decisionId }] });
    expect((await use("get_activity", { decision_id: mine.decisionId })).json.result).toMatchObject({ isError: false, structuredContent: { id: mine.decisionId } });
    expect((await use("list_waiting")).json.result.structuredContent.waiting).toHaveLength(1);
    for (const [name, args] of [["list_activity", {}], ["list_waiting", {}], ["list_scheduled", {}], ["list_rules", {}], ["get_insights", { days: 7 }]] as const) {
      expect((await use(name, args)).json.result.isError, name).toBe(false);
      expect((await use(name, args, theirs.token)).text, name).not.toMatch(/Private/);
    }
    expect((await use("get_activity", { decision_id: mine.decisionId }, theirs.token)).text).toBe((await use("get_activity", { decision_id: "invented" }, theirs.token)).text);
    expect((await use("list_activity", { limit: 5000 })).json.result.isError).toBe(true);
    expect((await use("list_activity", { account: OTHER })).json.result.isError).toBe(true);
    const log = await listServerRequests(db, ACCOUNT);
    expect(log.map((entry) => entry.what)).toContain("tool:get_activity");
    expect(JSON.stringify(log)).not.toContain(mine.decisionId);
    expect(await listServerRequests(db, OTHER)).toSatisfy((rows: any[]) => rows.length > 0 && rows.every((row) => !log.some((mine) => mine.id === row.id)));
  });
  it("needs the right to read", async () => {
    const writes = await makeKey(["rules:write"]);
    expect((await modern("tools/list", {}, {}, writes.token)).json.result.tools).toEqual([]);
    expect((await use("list_rules", {}, writes.token)).json.error.code).toBe(-32602);
  });
});

describe("proposing", () => {
  const propose = (args: object, value = key) => use("propose_action", { why: "It is a  receipt.", ...args }, value);
  it("is off until the user switches it on for a key, and never on for one that can approve", async () => {
    const { decisionId } = await addAction(db, ACCOUNT, { status: "applied" });
    expect((await propose({ decision_id: decisionId, action: "star" })).json.error.message).toContain("may not use it");
    const both = await makeKey(["read", "review:write"]);
    expect((await setMayPropose(db, ACCOUNT, both.key.id, true)).ok).toBe(false);
    await db.query("insert into tool_server_keys (key_id, mail_account_id, may_propose) values ($1, $2, true)", [both.key.id, ACCOUNT]); // even written by hand
    expect((await propose({ decision_id: decisionId, action: "star" }, both.token)).json.error).toBeDefined();
    await setMayPropose(db, ACCOUNT, keyId, true);
    expect((await modern("tools/list")).json.result.tools).toHaveLength(7);
    await setMayPropose(db, ACCOUNT, keyId, false);
    expect((await propose({ decision_id: decisionId, action: "star" })).json.error).toBeDefined();
  });
  it("puts an ordinary waiting action in the review queue, which the user decides", async () => {
    await setMayPropose(db, ACCOUNT, keyId, true);
    const { decisionId } = await addAction(db, ACCOUNT, { status: "applied" });
    const made = (await propose({ decision_id: decisionId, action: "label", label: "Receipts" })).json.result;
    const id = made.structuredContent.action_id;
    expect(await actionRow(db, id)).toMatchObject({ type: "label", tier: 1, status: "awaiting_approval", params: { label: "Receipts" }, policy_reason: expect.stringContaining("“It is a receipt.”") });
    expect(await db.query("select 1 from jobs where type = 'execute-action'")).toEqual([]);
    expect((await propose({ decision_id: decisionId, action: "label", label: "Receipts" })).json.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("already waiting") }] });
    expect((await call(approvals.POST, { params: { id }, body: { decision: "approve" } })).status).toBe(200);
    expect((await actionRow(db, id)).status).toBe("pending");
  });
  it("refuses what could send, what is not theirs, and too much", async () => {
    await setMayPropose(db, ACCOUNT, keyId, true);
    const mine = await addAction(db, ACCOUNT, { status: "applied" });
    const theirs = await addAction(db, OTHER, { status: "applied" });
    for (const action of ["reply", "forward", "call_tool", "send_draft", "trash"]) expect((await propose({ decision_id: mine.decisionId, action })).json.result.isError, action).toBe(true);
    const refusals = [await propose({ decision_id: theirs.decisionId, action: "star" }), await propose({ decision_id: "invented", action: "star" })];
    expect(refusals[0]!.text).toBe(refusals[1]!.text);
    for (const bad of [{ action: "label" }, { action: "label", label: "INBOX" }, { action: "draft_reply" }, { action: "star", why: " \u200b " }]) expect((await propose({ decision_id: mine.decisionId, ...bad })).json.result.isError, JSON.stringify(bad)).toBe(true);
    expect(await db.query("select 1 from tool_proposals")).toEqual([]);
    const together = await Promise.all([1, 2, 3].map(() => propose({ decision_id: mine.decisionId, action: "star" })));
    expect(together.filter((answer) => !answer.json.result.isError)).toHaveLength(1);
    const [row] = await db.query("select * from tool_proposals");
    for (let n = 1; n < PROPOSALS_WAITING; n++) {
      const { actionId } = await addAction(db, ACCOUNT);
      await db.query("insert into tool_proposals (id, mail_account_id, key_id, key_name, action_id, why) values ($1,$2,$3,'x',$4,'x')", [`p${n}`, ACCOUNT, row.key_id, actionId]);
    }
    expect((await propose({ decision_id: mine.decisionId, action: "archive" })).json.result.content[0].text).toContain("proposals are waiting");
  });
});
