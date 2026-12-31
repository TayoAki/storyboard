import { getAccountSettings, getTeamConversation, listMembers, memberAccess, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as addRouted } from "@/app/api/team/approval-rules/route";
import { POST as bulk } from "@/app/api/team/conversations/bulk/route";
import { POST as comment } from "@/app/api/team/conversations/[threadId]/comments/route";
import { POST as presence } from "@/app/api/team/conversations/[threadId]/presence/route";
import { PATCH as change } from "@/app/api/team/conversations/[threadId]/route";
import { POST as accept } from "@/app/api/team/invitations/accept/route";
import { POST as invite } from "@/app/api/team/invitations/route";
import { POST as leave } from "@/app/api/team/leave/route";
import { PATCH as setRole } from "@/app/api/team/members/[id]/route";
import { POST as seen } from "@/app/api/team/mentions/seen/route";
import { POST as sample } from "@/app/api/team/sample/route";
import { PUT as saveSettings } from "@/app/api/team/settings/route";
import { POST as transfer } from "@/app/api/team/transfer/route";
import { classifyPath } from "@/lib/auth/policy";
import { navBadges } from "@/lib/nav-badges";
import { runAs } from "@/lib/auth/context";
import { ACCOUNT, addAction, call, callProxy, callThroughProxy, OTHER, OTHER_USER, OWNER, reset, setupDb, tokenFor, USER } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const join = async (role: string, select = true) => {
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $2, $3) on conflict (user_id, mailbox_id) do update set role = excluded.role", [OTHER_USER, ACCOUNT, role]);
  if (select) await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
};
const PATH = "/api/team";

describe("joining", () => {
  it("make a link, open it while signed out, sign in, join, and land in the shared mailbox", async () => {
    const made = await callThroughProxy(invite, { path: `${PATH}/invitations`, body: { role: "member", email: "them@elsewhere.test", days: 3 } });
    expect(made.status).toBe(200);
    expect(made.headers.get("cache-control")).toBe("no-store");
    const { token } = made.json;
    // Signed out, the link leads to sign-in and back.
    expect(classifyPath(`/invite/${token}`)).toBe("protected");
    expect((await callProxy({ path: `/invite/${token}`, as: "nobody" })).headers.get("location")).toBe(`http://test.local/login?next=${encodeURIComponent(`/invite/${token}`)}`);
    // Someone without any mailbox can open and accept it.
    await db.query("delete from mail_accounts where id = $1", [OTHER]);
    expect((await callProxy({ path: `/invite/${token}`, as: "other" })).passed).toBe(true);
    expect((await callThroughProxy(accept, { path: `${PATH}/invitations/accept`, as: "other", body: { token } })).json).toEqual({ ok: true, mailboxId: ACCOUNT });
    expect(await memberAccess(db, OTHER_USER, ACCOUNT)).toMatchObject({ role: "member" });
    expect((await callProxy({ path: "/team", as: "other" })).passed).toBe(true);
    expect((await call(accept, { as: "other", body: { token } })).status).toBe(404);
  });

  it("refuses bad input and people who may not invite", async () => {
    for (const body of [{}, { role: "owner" }, { role: "boss" }, { role: "member", email: "not an address" }, { role: "member", days: 0 }, { role: "member", days: 400 }]) expect((await call(invite, { body })).status, JSON.stringify(body)).toBe(400);
    expect((await call(accept, { as: "other", body: { token: "x".repeat(200) } })).status).toBe(400);
    await join("member");
    expect((await callThroughProxy(invite, { path: `${PATH}/invitations`, as: "other", body: { role: "viewer" } })).status).toBe(403);
    expect(await db.query("select 1 from team_invitations")).toHaveLength(0);
  });
});

describe("the team", () => {
  it("roles, leaving and handing over", async () => {
    await join("member");
    expect((await call(setRole, { method: "PATCH", params: { id: OTHER_USER }, body: { role: "owner" } })).status).toBe(400);
    expect((await call(setRole, { method: "PATCH", params: { id: OTHER_USER }, body: { role: "viewer" } })).status).toBe(200);
    expect((await callThroughProxy(leave, { path: `${PATH}/leave`, method: "POST" })).status).toBe(403); // the owner
    expect((await callThroughProxy(leave, { path: `${PATH}/leave`, method: "POST", as: "other" })).status).toBe(200); // a viewer may leave
    expect(await listMembers(db, ACCOUNT)).toHaveLength(1);

    await join("admin");
    const hand = (confirm: string, as: "web" | "other" = "web") => callThroughProxy(transfer, { path: `${PATH}/transfer`, as, body: { userId: OTHER_USER, confirm } });
    expect((await hand("wrong")).status).toBe(400);
    expect((await hand(OWNER, "other")).status).toBe(403);
    expect((await hand(OWNER)).status).toBe(200);
    expect((await listMembers(db, ACCOUNT)).map((member) => [member.id, member.role])).toEqual([[OTHER_USER, "owner"], [USER, "admin"]]);
  });

  it("settings: checked, logged, and only for those who manage the team", async () => {
    const good = { name: "Front desk", send: "admin", rules: "member", replies: "admin" };
    for (const body of [{}, { ...good, send: "viewer" }, { ...good, name: "x".repeat(61) }]) expect((await call(saveSettings, { method: "PUT", body })).status).toBe(400);
    expect((await call(saveSettings, { method: "PUT", body: good })).status).toBe(200);
    expect(await memberAccess(db, USER, ACCOUNT)).toMatchObject({ policy: { send: "admin", rules: "member", replies: "admin" } });
    expect((await db.query("select kind, actor_id, detail->'changed' as changed from team_events"))[0]).toEqual({ kind: "settings_changed", actor_id: USER, changed: ["name", "send", "replies"] });
    await join("member");
    expect((await callThroughProxy(saveSettings, { path: `${PATH}/settings`, method: "PUT", as: "other", body: good })).status).toBe(403);
    expect((await getAccountSettings(db, ACCOUNT)).timezone).toBeTruthy();
  });

  it("an approval rule nobody could satisfy is refused", async () => {
    const two = { ruleId: null, covers: "sends", approverId: null, approverRole: "member", needed: 2 };
    expect(await call(addRouted, { body: two })).toMatchObject({ status: 400, json: { error: expect.stringMatching(/only one person/) } });
    await join("viewer");
    expect((await call(addRouted, { body: two })).status).toBe(400);
    expect((await call(addRouted, { body: { ...two, needed: 1, approverId: OTHER_USER } })).status).toBe(400);
    expect((await call(addRouted, { body: { ...two, needed: 1, ruleId: "someone-elses" } })).status).toBe(400);
    await join("member");
    expect((await call(addRouted, { body: two })).status).toBe(200);
    expect((await call(addRouted, { body: { ...two, needed: 3 } })).status).toBe(400);
  });
});

describe("conversations", () => {
  it("assign, set a status and comment with a mention that shows in the sidebar until it is read", async () => {
    await join("member");
    const { messageId } = await addAction(db, ACCOUNT);
    const threadId = `t_${messageId}`;
    const at = (extra: object) => ({ params: { threadId }, ...extra });
    expect((await call(change, at({ method: "PATCH", body: {} }))).status).toBe(400);
    expect((await call(change, { method: "PATCH", params: { threadId: "invented" }, body: { status: "done" } })).status).toBe(404);
    expect((await call(change, at({ method: "PATCH", body: { assigneeId: OTHER_USER, status: "waiting" } }))).json.conversation).toMatchObject({ assigneeId: OTHER_USER, status: "waiting", subject: "Your receipt" });
    expect((await call(comment, at({ as: "other", body: { body: "   " } }))).status).toBe(400);
    expect((await call(comment, at({ as: "other", body: { body: "Look at this", mentions: [USER] } }))).status).toBe(200);
    const badge = (who: "web" | "other") => runAs(tokenFor(who), () => navBadges(ACCOUNT, db)).then((badges) => badges.mentions?.count);
    expect([await badge("web"), await badge("other")]).toEqual([1, 0]);
    expect((await call(seen, { body: { threadId } })).json.seen).toBe(1);
    expect(await badge("web")).toBe(0);
    expect((await call(bulk, { body: { threadIds: [threadId, "invented"], change: { status: "done" } } })).json).toMatchObject({ done: 1, problem: "That conversation was not found." });
    expect((await getTeamConversation(db, ACCOUNT, threadId))!.status).toBe("done");
  });

  it("says who else is replying; with one person in the mailbox it stores nothing", async () => {
    const ping = (as: "web" | "other", doing: string | null) => call(presence, { as, params: { threadId: "t1" }, body: { doing } });
    expect((await ping("web", "replying")).json).toMatchObject({ alone: true });
    expect(await db.query("select 1 from team_presence")).toHaveLength(0);
    await join("member");
    await ping("other", "replying");
    expect((await ping("web", "replying")).json.others).toMatchObject([{ userId: OTHER_USER, doing: "replying" }]);
    // Their own mailbox has a conversation with the same id: nothing crosses over.
    await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [OTHER, OTHER_USER]);
    expect((await ping("other", "replying")).json).toMatchObject({ alone: true, others: [] });
    expect((await ping("web", "typing")).status).toBe(400);
  });
});

it("sample data only in a sandbox mailbox", async () => {
  await reset(db, "composio");
  expect((await call(sample, { method: "POST" })).status).toBe(400);
  expect(await listMembers(db, ACCOUNT)).toHaveLength(1);
});
