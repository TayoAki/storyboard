import { randomUUID } from "node:crypto";
import { currentActor, listMailboxes, lockRule, memberAccess, removeMailbox, removeMember, requestMailboxOps, requestSendDraft, selectMailbox, upsertConnectedMailbox, verifyApiKey, withActor, type Db } from "@app/db";
import { headers } from "next/headers";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteData } from "@/app/api/accounts/[id]/route";
import * as approval from "@/app/api/approvals/[id]/route";
import { POST as approveMany } from "@/app/api/approvals/bulk/route";
import * as oneKey from "@/app/api/developers/keys/[id]/route";
import { POST as rotateKey } from "@/app/api/developers/keys/[id]/rotate/route";
import { POST as createKey } from "@/app/api/developers/keys/route";
import { POST as mailOps } from "@/app/api/mail/ops/route";
import { DELETE as removeLearned } from "@/app/api/patterns/[id]/route";
import { POST as addLearned } from "@/app/api/patterns/route";
import * as rule from "@/app/api/rules/[id]/route";
import { PUT as limitRuleField } from "@/app/api/rules/fields/route";
import { POST as reorder } from "@/app/api/rules/reorder/route";
import * as rules from "@/app/api/rules/route";
import { POST as makeSet } from "@/app/api/rules/sets/route";
import { POST as v1Approve } from "@/app/api/v1/review/[id]/approve/route";
import { GET as v1Review } from "@/app/api/v1/review/route";
import * as v1Rule from "@/app/api/v1/rules/[id]/route";
import { POST as v1Reorder } from "@/app/api/v1/rules/reorder/route";
import { GET as v1Rules, POST as v1CreateRule } from "@/app/api/v1/rules/route";
import { currentAccount } from "@/lib/account";
import { NEED_HEADER } from "@/lib/auth/access";
import { api, errorCode } from "./api-v1-helpers";
import { ACCOUNT, addAction, addRule, call, callProxy, callThroughProxy, OTHER, OTHER_USER, reset, setupDb, tokenFor, USER, VALID_RULE } from "./helpers";

vi.mock("next/headers", async (original) => ({ ...(await original<typeof import("next/headers")>()), headers: vi.fn(), cookies: vi.fn() }));

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await join("member");
  await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
});
afterAll(() => db.close());

/** The second person, in the first person's mailbox with this role. */
const join = (role: string) => db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
const policy = (column: "send_by" | "rules_by" | "replies_by", value: string) => db.query(`insert into team_settings (mail_account_id, ${column}) values ($1, $2) on conflict (mail_account_id) do update set ${column} = excluded.${column}`, [ACCOUNT, value]);
const statusOf = async (id: string) => (await db.query("select status from actions_log where id = $1", [id]))[0].status;
const ownerActor = async () => (await memberAccess(db, USER, ACCOUNT))!;

describe("a change of role while signed in", () => {
  it("counts from the very next request, without signing in again", async () => {
    const make = (name: string) => callThroughProxy(rules.POST, { path: "/api/rules", as: "other", body: { ...VALID_RULE, name } });
    expect((await make("As a member")).status).toBe(200);
    await join("viewer");
    expect(await make("As a viewer")).toMatchObject({ status: 403 });
    expect((await callThroughProxy(rules.GET, { path: "/api/rules", as: "other" })).json.rules).toHaveLength(1);
    await join("member");
    await policy("rules_by", "admin");
    expect(await make("When only admins may")).toMatchObject({ status: 403, json: { error: "Only the owner and admins can change rules." } });
    await join("admin");
    expect((await make("As an admin")).status).toBe(200);
  });

  it("someone removed is back in their own mailbox at once, with nothing of the shared one", async () => {
    await addRule(db, ACCOUNT, "Shared rule");
    expect((await call(rules.GET, { as: "other" })).text).toContain("Shared rule");
    await removeMember(db, await ownerActor(), OTHER_USER);
    expect((await call(rules.GET, { as: "other" })).json.rules).toEqual([]);
    await callThroughProxy(rules.POST, { path: "/api/rules", as: "other", body: VALID_RULE });
    expect(await db.query("select mail_account_id from rules where name = $1", [VALID_RULE.name])).toEqual([{ mail_account_id: OTHER }]);
  });
});

describe("behind the proxy", () => {
  it("the route checks again, on the mailbox it is really given", async () => {
    await join("viewer");
    // Straight to the handler, as if the selected mailbox had changed after the proxy looked.
    const result = await call(rules.POST, { as: "other", body: VALID_RULE });
    expect(result).toMatchObject({ status: 403, json: { thrown: true } });
    expect(await db.query("select 1 from rules")).toHaveLength(0);
  });

  it("a request that did not pass the proxy is refused, and the header a browser sends is replaced", async () => {
    const jar = { get: () => ({ value: tokenFor("other") }) };
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue(jar as never);
    vi.mocked(headers).mockResolvedValue(new Headers() as never);
    await expect(currentAccount()).rejects.toThrow(/did not pass the sign-in check/);
    vi.mocked(headers).mockResolvedValue(new Headers({ [NEED_HEADER]: "owner" }) as never);
    await expect(currentAccount()).rejects.toThrow(/Only the owner/);
    vi.mocked(headers).mockResolvedValue(new Headers({ [NEED_HEADER]: "act" }) as never);
    expect((await currentAccount())?.id).toBe(ACCOUNT);

    const sent = await callProxy({ path: "/api/rules", method: "POST", as: "other", headers: { [NEED_HEADER]: "self" } });
    expect(sent.headers.get(`x-middleware-request-${NEED_HEADER}`)).toBe("rules");
  });

  it("the commands that queue mailbox work refuse too, whichever route calls them", async () => {
    await join("viewer");
    const viewer = (await memberAccess(db, OTHER_USER, ACCOUNT))!;
    await withActor(viewer, async () => {
      expect(await requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "archive", threadId: "t1" }] })).toMatchObject({ ok: false, error: expect.stringMatching(/Viewers can look/) });
      expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId: "d1" })).toMatchObject({ ok: false });
      // A person's request never reaches a mailbox other than the one it was checked for.
      expect(await requestMailboxOps(db, { accountId: OTHER, ops: [{ op: "archive", threadId: "t1" }] })).toMatchObject({ ok: false });
    });
    await join("member");
    await policy("send_by", "admin");
    await withActor((await memberAccess(db, OTHER_USER, ACCOUNT))!, async () => {
      expect(await requestMailboxOps(db, { accountId: ACCOUNT, ops: [{ op: "archive", threadId: "t1" }] })).toMatchObject({ ok: true });
      expect(await requestSendDraft(db, { accountId: ACCOUNT, draftId: "d1" })).toMatchObject({ ok: false, error: "Only the owner and admins can send email from this mailbox." });
    });
    expect(currentActor()).toBeNull();
  });

  it("records who asked, in a route that knows nothing about teams", async () => {
    const { messageId } = await addAction(db, ACCOUNT);
    const result = await call(mailOps, { as: "other", body: { ops: [{ op: "archive", messageId }], action: "archive", messageIds: [messageId], threadIds: [`t_${messageId}`] } });
    expect(result.status).toBeLessThan(300);
    expect(await db.query("select requested_by from mailbox_batches")).toEqual([{ requested_by: OTHER_USER }]);
  });
});

describe("addresses that name a mailbox go by the role in that mailbox", () => {
  it("an admin elsewhere cannot remove it, and the owner of another mailbox gains nothing", async () => {
    await join("admin");
    // Looking at their own mailbox, where they are the owner.
    await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [OTHER, OTHER_USER]);
    const body = { confirm: "me@mycompany.test" };
    const result = await callThroughProxy(deleteData, { path: `/api/accounts/${ACCOUNT}`, method: "DELETE", params: { id: ACCOUNT }, as: "other", body });
    expect(result.status).toBe(403);
    // The database command does not rely on that.
    expect(await removeMailbox(db, { userId: OTHER_USER, mailboxId: ACCOUNT })).toEqual({ removed: false, rows: 0 });
    expect(await db.query("select 1 from mail_accounts where id = $1", [ACCOUNT])).toHaveLength(1);
  });

  it("a member cannot point the mailbox at a connection of their own", async () => {
    await reset(db, "composio");
    await join("member");
    const connect = () => upsertConnectedMailbox(db, { userId: OTHER_USER, provider: "composio", email: "me@mycompany.test", externalId: "theirs" });
    expect((await connect()).ok).toBe(false);
    await join("admin");
    expect((await connect()).ok).toBe(true);
  });

  it("removing a shared mailbox leaves everyone in it with a working default", async () => {
    await db.query("update mailbox_members set is_default = (mailbox_id = $2) where user_id = $1", [OTHER_USER, OTHER]);
    await db.query("update mailbox_members set is_default = false where user_id = $1", [OTHER_USER]);
    await db.query("update mailbox_members set is_default = true where user_id = $1 and mailbox_id = $2", [OTHER_USER, ACCOUNT]);
    expect((await removeMailbox(db, { userId: USER, mailboxId: ACCOUNT })).removed).toBe(true);
    expect((await listMailboxes(db, OTHER_USER)).map((mailbox) => [mailbox.id, mailbox.isDefault])).toEqual([[OTHER, true]]);
  });
});

describe("API keys", () => {
  const make = (as: "web" | "other", scopes: string[], name = "Key") => call(createKey, { as, body: { name, scopes } });

  it("cannot be given more than the person has", async () => {
    await policy("rules_by", "admin");
    const refused = await make("other", ["read", "rules:write"]);
    expect(refused).toMatchObject({ status: 400, json: { error: expect.stringMatching(/never do more than the person who made it/) } });
    expect((await make("other", ["read"])).status).toBe(200);
    expect((await make("web", ["read", "rules:write"])).status).toBe(200);
    await join("viewer");
    expect((await callProxy({ path: "/api/developers/keys", method: "POST", as: "other" })).status).toBe(403);
  });

  it("lose rights the moment their maker does, and get them back with the role", async () => {
    const { token } = (await make("other", ["read", "rules:write", "review:write"])).json;
    expect((await api(v1CreateRule, token, { url: "/api/v1/rules", body: VALID_RULE })).status).toBe(201);
    await join("viewer");
    const refused = await api(v1CreateRule, token, { url: "/api/v1/rules", body: { ...VALID_RULE, name: "Second" } });
    expect([refused.status, errorCode(refused)]).toEqual([403, "not_permitted"]);
    const { actionId } = await addAction(db, ACCOUNT);
    expect((await api(v1Approve, token, { url: `/api/v1/review/${actionId}/approve`, method: "POST", params: { id: actionId } })).status).toBe(403);
    expect(await statusOf(actionId)).toBe("awaiting_approval");
    expect((await api(v1Rules, token, { url: "/api/v1/rules" })).status).toBe(200); // a viewer may look
    await join("member");
    expect((await api(v1Approve, token, { url: `/api/v1/review/${actionId}/approve`, method: "POST", params: { id: actionId } })).status).toBe(200);
  });

  it("stop for good when their maker goes, even if they come back", async () => {
    const { token } = (await make("other", ["read"])).json;
    const owners = (await make("web", ["read"], "Owner’s")).json.token;
    await removeMember(db, await ownerActor(), OTHER_USER);
    expect((await api(v1Rules, token, { url: "/api/v1/rules" })).status).toBe(401);
    await join("admin");
    expect(await verifyApiKey(db, token)).toEqual({ ok: false, reason: "revoked" });
    expect((await verifyApiKey(db, owners)).ok).toBe(true);
  });

  it("of a colleague cannot be replaced, renamed or revoked by a member; an admin who replaces one gets a key of their own", async () => {
    const owners = (await make("web", ["read", "rules:write", "review:write"])).json.key.id;
    for (const [handler, method, body] of [[rotateKey, "POST"], [oneKey.DELETE, "DELETE"], [oneKey.PATCH, "PATCH", { name: "Mine" }]] as const) {
      expect((await call(handler, { as: "other", method, params: { id: owners }, body })).status).toBe(403);
    }
    expect(await db.query("select name, revoked_at from api_keys where id = $1", [owners])).toEqual([{ name: "Key", revoked_at: null }]);
    await join("admin");
    const rotated = await call(rotateKey, { as: "other", method: "POST", params: { id: owners } });
    expect(rotated.status).toBe(200);
    expect(await verifyApiKey(db, rotated.json.token)).toMatchObject({ ok: true, actor: { userId: OTHER_USER, role: "admin" } });
  });
});

describe("rules an admin has locked", () => {
  let locked: string;
  beforeEach(async () => {
    locked = await addRule(db, ACCOUNT, "Keep every invoice");
    expect((await lockRule(db, await ownerActor(), locked, "For the accountant")).ok).toBe(true);
  });
  const untouched = async () => expect(await db.query("select enabled, name from rules where id = $1", [locked])).toEqual([{ enabled: true, name: "Keep every invoice" }]);

  it("cannot have a field limited, though that address names the rule only in the body", async () => {
    const body = { ruleId: locked, type: "label", param: "label", template: "{{choose}}", allowed: ["A"] };
    expect(await callThroughProxy(limitRuleField, { path: "/api/rules/fields", method: "PUT", as: "other", body })).toMatchObject({ status: 403, json: { error: expect.stringMatching(/locked/) } });
    expect((await callThroughProxy(limitRuleField, { path: "/api/rules/fields", method: "PUT", body })).json.error).not.toMatch(/locked/);
    await untouched();
  });

  it("cannot be switched off, edited or deleted by a member: not in the app, not with a key", async () => {
    const attempts = [["PATCH", { enabled: false }], ["PUT", { ...VALID_RULE, name: "Other" }], ["DELETE", undefined]] as const;
    for (const [method, body] of attempts) {
      const result = await callThroughProxy(rule[method], { path: `/api/rules/${locked}`, method, params: { id: locked }, as: "other", body });
      expect(result, method).toMatchObject({ status: 403, json: { error: expect.stringMatching(/locked/) } });
      // Past the proxy, the database itself refuses.
      expect(await call(rule[method], { url: `/api/rules/${locked}`, method, params: { id: locked }, as: "other", body }), method).toMatchObject({ status: 403, json: { error: expect.stringMatching(/locked/) } });
    }
    const { token } = (await call(createKey, { as: "other", body: { name: "K", scopes: ["read", "rules:write"] } })).json;
    for (const [method, body] of attempts) {
      const result = await api(v1Rule[method], token, { url: `/api/v1/rules/${locked}`, method, params: { id: locked }, body });
      expect([result.status, errorCode(result)], method).toEqual([403, "rule_locked"]);
    }
    await untouched();
  });

  it("cannot be got round by a rule set, by the order of the rules, or by code that does not say who is asking", async () => {
    const set = { name: "Off switch", enabled: false, schedule: null, ruleIds: [locked] };
    for (const as of ["other", "web"] as const) expect(await call(makeSet, { as, body: set, url: "/api/rules/sets" })).toMatchObject({ status: 403, json: { error: expect.stringMatching(/locked/) } });
    // the owner either: a set can be switched off by anyone
    const second = await addRule(db, ACCOUNT, "Second");
    const order = { ids: [second, locked] };
    expect((await callThroughProxy(reorder, { path: "/api/rules/reorder", as: "other", body: order })).status).toBe(403);
    const { token } = (await call(createKey, { as: "other", body: { name: "K", scopes: ["rules:write"] } })).json;
    expect(errorCode(await api(v1Reorder, token, { url: "/api/v1/rules/reorder", body: order }))).toBe("rule_locked");
    await expect(db.query("update rules set enabled = false where id = $1", [locked])).rejects.toMatchObject({ code: "IBL01" });
    await expect(db.query("delete from rules where id = $1", [locked])).rejects.toMatchObject({ code: "IBL01" });
    await untouched();
    // Other rules are still the member's to change, and the owner may do everything.
    expect((await callThroughProxy(rule.DELETE, { path: `/api/rules/${second}`, method: "DELETE", params: { id: second }, as: "other" })).status).toBe(200);
    expect((await callThroughProxy(rule.PATCH, { path: `/api/rules/${locked}`, method: "PATCH", params: { id: locked }, body: { enabled: false } })).status).toBe(200);
  });

  it("cannot be weakened by what the app learns, by adding or by removing", async () => {
    const never = { ruleId: locked, field: "from", value: "bills@supplier.test", exclude: true };
    expect(await call(addLearned, { as: "other", url: "/api/patterns", body: never })).toMatchObject({ status: 403, json: { error: expect.stringMatching(/locked/) } });
    const made = await call(addLearned, { url: "/api/patterns", body: never });
    expect(made.status).toBe(200);
    expect((await call(removeLearned, { as: "other", method: "DELETE", url: "/api/patterns/x", params: { id: made.json.pattern.id } })).status).toBe(403);
    expect(await db.query("select id from sender_patterns where rule_id = $1", [locked])).toHaveLength(1);
  });

  it("do not stand in the way of deleting the mailbox’s data", async () => {
    expect((await removeMailbox(db, { userId: USER, mailboxId: ACCOUNT })).removed).toBe(true);
    await reset(db);
  });
});

describe("when only admins may send", () => {
  const sending = { ...VALID_RULE, name: "Pass on bills", trustLevel: "auto_all", actions: [{ type: "forward", params: { to: "books@mycompany.test" } }] };
  const post = (as: "web" | "other", body: object) => call(rules.POST, { as, url: "/api/rules", body });
  const onlyAdminsSend = () => db.query("insert into team_settings (mail_account_id, send_by) values ($1, 'admin') on conflict (mail_account_id) do update set send_by = 'admin'", [ACCOUNT]);
  const refusedToSend = { status: 403, json: { error: expect.stringMatching(/only the owner and admins can send/) } };

  it("a member cannot have a rule send for them: not new, edited, switched on, through a set, a learned sender or a key", async () => {
    expect((await post("other", { ...sending, name: "Before the setting" })).status).toBe(200);
    await onlyAdminsSend();
    expect(await post("other", sending)).toMatchObject(refusedToSend);
    const asks = await post("other", { ...sending, trustLevel: "auto_reversible" }); // it asks before it sends
    expect(asks.status).toBe(200);
    const own = { params: { id: asks.json.id }, url: "/api/rules/x", as: "other" } as const;
    expect(await call(rule.PUT, { ...own, method: "PUT", body: sending })).toMatchObject(refusedToSend);

    const { id } = (await post("web", { ...sending, name: "The owner's" })).json;
    const theirs = { params: { id }, url: "/api/rules/x", as: "other" } as const;
    expect(await call(rule.PUT, { ...theirs, method: "PUT", body: { ...sending, name: "Wider", conditions: { subject: "a" } } })).toMatchObject(refusedToSend);
    expect(await call(addLearned, { as: "other", url: "/api/patterns", body: { ruleId: id, field: "from", value: "new@x.test", exclude: false } })).toMatchObject(refusedToSend);
    expect(await call(makeSet, { as: "other", url: "/api/rules/sets", body: { name: "Set", enabled: true, schedule: null, ruleIds: [id] } })).toMatchObject(refusedToSend);
    // Stopping it is always allowed; starting it again is not.
    expect((await call(rule.PATCH, { ...theirs, method: "PATCH", body: { enabled: false } })).status).toBe(200);
    expect(await call(rule.PATCH, { ...theirs, method: "PATCH", body: { enabled: true } })).toMatchObject(refusedToSend);

    const { token } = (await call(createKey, { as: "other", body: { name: "K", scopes: ["read", "rules:write"] } })).json;
    const viaKey = await api(v1Rule.PATCH, token, { url: `/api/v1/rules/${id}`, method: "PATCH", params: { id }, body: { enabled: true } });
    expect([viaKey.status, errorCode(viaKey)]).toEqual([403, "not_permitted"]);
    await expect(db.query("update rules set enabled = true where id = $1", [id])).rejects.toMatchObject({ code: "IBL02" }); // code that does not say who is asking
    expect((await call(rule.PATCH, { ...theirs, as: "web", method: "PATCH", body: { enabled: true } })).status).toBe(200);
  });
});

describe("approving", () => {
  const send = () => addAction(db, ACCOUNT, { type: "reply", tier: 2, params: { body: "Yes, Tuesday works." } });
  const approve = (id: string, as: "web" | "other", edited?: object) => call(approveMany, { as, url: "/api/approvals/bulk", body: { items: [{ id, decision: "approve", edited }] } });
  const need = (values: object) => {
    const row = { covers: "sends", approver_id: null, approver_role: "admin", needed: 1, ...values };
    return db.query("insert into team_approval_rules (id, mail_account_id, position, covers, approver_id, approver_role, needed) values ($1, $2, 0, $3, $4, $5, $6)", [`apr_${randomUUID()}`, ACCOUNT, row.covers, row.approver_id, row.approver_role, row.needed]);
  };

  it("something that sends needs the right to send", async () => {
    await policy("send_by", "admin");
    const { actionId } = await send();
    expect((await approve(actionId, "other")).json.results[0]).toMatchObject({ ok: false, outcome: "not_allowed" });
    expect((await call(approval.POST, { as: "other", params: { id: actionId }, body: { decision: "approve" } })).status).toBe(403);
    expect(await statusOf(actionId)).toBe("awaiting_approval");
    const { actionId: archive } = await addAction(db, ACCOUNT);
    expect((await approve(archive, "other")).json.results[0].outcome).toBe("approved");
  });

  it("goes to the person or role chosen, in the app and with a key; when that person is gone, to an admin", async () => {
    await need({ approver_id: OTHER_USER });
    const { actionId } = await send();
    expect((await approve(actionId, "web")).json.results[0]).toMatchObject({ outcome: "not_allowed", message: "This has to be approved by them@elsewhere.test." });
    const owners = (await call(createKey, { body: { name: "K", scopes: ["read", "review:write"] } })).json.token;
    expect(errorCode(await api(v1Approve, owners, { url: `/api/v1/review/${actionId}/approve`, method: "POST", params: { id: actionId } }))).toBe("not_permitted");
    expect((await api(v1Review, owners, { url: "/api/v1/review" })).json.data).toHaveLength(1);
    await removeMember(db, await ownerActor(), OTHER_USER);
    expect((await approve(actionId, "web")).json.results[0].outcome).toBe("approved");
    expect(await db.query("select user_id, via from team_approvals")).toEqual([{ user_id: USER, via: "app" }]);
  });

  it("with two approvers: the first is recorded, the same person twice is still one, the second starts it once", async () => {
    await need({ needed: 2, approver_role: "member" });
    const { actionId } = await send();
    expect((await approve(actionId, "other")).json.results[0]).toMatchObject({ ok: true, outcome: "needs_second" });
    expect((await approve(actionId, "other")).json.results[0].outcome).toBe("needs_second");
    // Their own key is still the same person.
    const { token } = (await call(createKey, { as: "other", body: { name: "K", scopes: ["review:write"] } })).json;
    expect((await api(v1Approve, token, { url: `/api/v1/review/${actionId}/approve`, method: "POST", params: { id: actionId } })).json.data.outcome).toBe("needs_second");
    expect([await statusOf(actionId), (await db.query("select 1 from jobs where type = 'execute-action'")).length]).toEqual(["awaiting_approval", 0]);
    expect((await approve(actionId, "web")).json.results[0].outcome).toBe("approved");
    expect([await statusOf(actionId), (await db.query("select 1 from jobs where type = 'execute-action'")).length]).toEqual(["pending", 1]);
  });

  it("an edit after the first approval needs both again, and both see the new words", async () => {
    await need({ needed: 2, approver_role: "member" });
    const { actionId } = await send();
    await approve(actionId, "other");
    expect((await approve(actionId, "web", { body: "Yes, and we will pay double." })).json.results[0].outcome).toBe("needs_second");
    expect((await db.query("select params from actions_log where id = $1", [actionId]))[0].params.body).toBe("Yes, and we will pay double.");
    expect(await statusOf(actionId)).toBe("awaiting_approval");
    expect((await approve(actionId, "other")).json.results[0].outcome).toBe("approved");
  });

  it("two people pressing at the same moment start it exactly once", async () => {
    await need({ needed: 2, approver_role: "member" });
    for (let round = 0; round < 5; round++) {
      const { actionId } = await send();
      const answers = await Promise.all([approve(actionId, "web"), approve(actionId, "other")]);
      expect(answers.map((answer) => answer.json.results[0].outcome).sort()).toEqual(["approved", "needs_second"]);
      expect(await statusOf(actionId)).toBe("pending");
    }
    expect(await db.query("select 1 from jobs where type = 'execute-action'")).toHaveLength(5);
  });

  it("a first approval by someone who is now a viewer no longer counts", async () => {
    await need({ needed: 2, approver_role: "member" });
    const { actionId } = await send();
    await approve(actionId, "other");
    await join("viewer");
    expect((await approve(actionId, "web")).json.results[0].outcome).toBe("needs_second");
    expect(await statusOf(actionId)).toBe("awaiting_approval");
  });

  it("names the person who decided, not the mailbox", async () => {
    const { actionId } = await addAction(db, ACCOUNT);
    await approve(actionId, "other");
    expect(await db.query("select actor from action_events where action_id = $1", [actionId])).toEqual([{ actor: "them@elsewhere.test" }]);
  });
});

it("a mailbox a person was added to never becomes the one they land in", async () => {
  expect(await selectMailbox(db, { sessionId: "invented", userId: OTHER_USER, mailboxId: ACCOUNT })).toBe(false);
  expect((await listMailboxes(db, OTHER_USER))[0]).toMatchObject({ id: OTHER, isDefault: true, role: "owner" });
});
