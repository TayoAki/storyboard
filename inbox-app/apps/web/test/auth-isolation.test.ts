import { createSession, findSession, getAccountSettings, listMailboxes, type Db } from "@app/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as erase } from "@/app/api/account/delete/route";
import { GET as exportData } from "@/app/api/account/export/route";
import { DELETE as removeMailbox, PATCH as updateMailbox } from "@/app/api/accounts/[id]/route";
import { GET as listAccounts, POST as addMailbox } from "@/app/api/accounts/route";
import { POST as selectMailbox } from "@/app/api/accounts/select/route";
import { POST as undo } from "@/app/api/actions/[id]/undo/route";
import { POST as decide } from "@/app/api/approvals/[id]/route";
import { GET as badges } from "@/app/api/nav/badges/route";
import { DELETE as deleteRule, GET as readRule, PUT as replaceRule } from "@/app/api/rules/[id]/route";
import { GET as listRules, POST as createRule } from "@/app/api/rules/route";
import { GET as readSettings, PATCH as saveSettings } from "@/app/api/settings/route";
import { screenAfterSwitch } from "@/components/accounts/AccountSwitcher";
import { currentAccount, requireAccount } from "@/lib/account";
import { runAs } from "@/lib/auth/context";
import { ACCOUNT, OTHER, OTHER_USER, USER, VALID_RULE, actionRow, addAction, addRule, call, jobsOfType, reset, setupDb, tokenFor } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.close());

describe("who the routes act for", () => {
  it("currentAccount and requireAccount return the caller's own mailbox", async () => {
    expect((await runAs(tokenFor("web"), () => requireAccount())).id).toBe(ACCOUNT);
    expect((await runAs(tokenFor("other"), () => requireAccount())).id).toBe(OTHER);
    expect(await runAs(null, () => currentAccount())).toBeNull();
    expect(await runAs("invented", () => currentAccount())).toBeNull();
    await expect(runAs(null, () => requireAccount())).rejects.toThrow("Not signed in");
    // Outside any request there is no caller at all.
    expect(await currentAccount()).toBeNull();
  });

  it("answers 401 to a caller who is not signed in, on every sampled route, and changes nothing", async () => {
    const ruleId = await addRule(db, ACCOUNT, "Mine");
    const { actionId } = await addAction(db, ACCOUNT);
    const attempts = [
      () => call(listRules, { as: "nobody" }),
      () => call(createRule, { as: "nobody", body: VALID_RULE }),
      () => call(readRule, { as: "nobody", params: { id: ruleId } }),
      () => call(deleteRule, { as: "nobody", method: "DELETE", params: { id: ruleId } }),
      () => call(decide, { as: "nobody", params: { id: actionId }, body: { decision: "approve" } }),
      () => call(undo, { as: "nobody", method: "POST", params: { id: actionId } }),
      () => call(readSettings, { as: "nobody" }),
      () => call(saveSettings, { as: "nobody", method: "PATCH", body: { displayName: "x" } }),
      () => call(exportData, { as: "nobody" }),
      () => call(erase, { as: "nobody", body: { confirm: "delete my data" } }),
      () => call(badges, { as: "nobody" }),
    ];
    for (const attempt of attempts) expect((await attempt()).status).toBe(401);
    expect(await db.query("select 1 from rules")).toHaveLength(1);
    expect((await actionRow(db, actionId)).status).toBe("awaiting_approval");
  });
});

describe("a second person cannot reach the first person's mailbox", () => {
  it("rules: sees only their own list, and the first person's rule is not found", async () => {
    const mine = await addRule(db, ACCOUNT, "Mine");
    await addRule(db, OTHER, "Theirs");
    expect((await call(listRules, { as: "other" })).json.rules.map((rule: { name: string }) => rule.name)).toEqual(["Theirs"]);
    expect((await call(listRules)).json.rules.map((rule: { name: string }) => rule.name)).toEqual(["Mine"]);

    expect((await call(readRule, { as: "other", params: { id: mine } })).status).toBe(404);
    expect((await call(replaceRule, { as: "other", method: "PUT", params: { id: mine }, body: { ...VALID_RULE, name: "Taken over" } })).status).toBe(404);
    expect((await call(deleteRule, { as: "other", method: "DELETE", params: { id: mine } })).status).toBe(404);
    expect(await db.query("select name from rules where id = $1", [mine])).toEqual([{ name: "Mine" }]);
    // The owner still can.
    expect((await call(readRule, { params: { id: mine } })).status).toBe(200);
    // What the second person creates lands in their own mailbox.
    const made = await call(createRule, { as: "other", body: VALID_RULE });
    expect((await db.query("select mail_account_id from rules where id = $1", [made.json.id]))[0].mail_account_id).toBe(OTHER);
  });

  it("approvals and undo: the first person's actions are not found and stay as they were", async () => {
    const waiting = await addAction(db, ACCOUNT);
    const applied = await addAction(db, ACCOUNT, { status: "applied", inverse: { op: "unarchive", messageId: "m1" } });
    for (const decision of ["approve", "reject"]) expect((await call(decide, { as: "other", params: { id: waiting.actionId }, body: { decision } })).status).toBe(404);
    expect((await call(undo, { as: "other", method: "POST", params: { id: applied.actionId } })).status).toBe(404);
    expect((await actionRow(db, waiting.actionId)).status).toBe("awaiting_approval");
    expect((await actionRow(db, applied.actionId)).status).toBe("applied");
    expect(await db.query("select 1 from jobs")).toHaveLength(0);
    // The owner's own calls work.
    expect((await call(decide, { params: { id: waiting.actionId }, body: { decision: "approve" } })).status).toBe(200);
    expect((await call(undo, { method: "POST", params: { id: applied.actionId } })).status).toBe(200);
    expect((await jobsOfType(db, "execute-action")).length + (await db.query("select 1 from jobs")).length).toBeGreaterThan(0);
  });

  it("settings: each person reads and writes only their own", async () => {
    await call(saveSettings, { method: "PATCH", body: { displayName: "Ana", confidenceThreshold: 0.9 } });
    expect((await call(readSettings, { as: "other" })).json.settings).toMatchObject({ displayName: null, confidenceThreshold: 0.7 });
    await call(saveSettings, { as: "other", method: "PATCH", body: { displayName: "Someone else" } });
    expect(await getAccountSettings(db, ACCOUNT)).toMatchObject({ displayName: "Ana", confidenceThreshold: 0.9 });
    expect(await getAccountSettings(db, OTHER)).toMatchObject({ displayName: "Someone else" });
  });

  it("export and delete: only the caller's own data", async () => {
    await addRule(db, ACCOUNT, "Mine");
    await addRule(db, OTHER, "Theirs");
    const theirs = await call(exportData, { as: "other" });
    expect(theirs.json.account.id).toBe(OTHER);
    expect(theirs.json.tables.rules.map((rule: { name: string }) => rule.name)).toEqual(["Theirs"]);
    expect(theirs.text).not.toContain("Mine");
    expect(theirs.text).not.toContain(ACCOUNT);

    expect((await call(erase, { as: "other", body: { confirm: "delete my data" } })).status).toBe(200);
    expect(await db.query("select name from rules")).toEqual([{ name: "Mine" }]);
  });

  it("export never contains a session, and deleting data leaves sign-in and the mailbox in place", async () => {
    const result = await call(exportData);
    expect(Object.keys(result.json.tables)).not.toEqual(expect.arrayContaining(["sessions", "mailbox_members", "user_identities"]));
    expect(result.text).not.toContain(tokenFor("web"));
    expect((await call(erase, { body: { confirm: "delete my data" } })).status).toBe(200);
    expect(await findSession(db, tokenFor("web"))).toMatchObject({ mailbox: { id: ACCOUNT } });
    expect((await listMailboxes(db, USER)).map((mailbox) => mailbox.id)).toEqual([ACCOUNT]);
    expect((await call(listRules)).status).toBe(200);
  });

  it("cannot select, rename, default or remove the first person's mailbox", async () => {
    expect((await call(selectMailbox, { as: "other", body: { id: ACCOUNT } })).status).toBe(404);
    expect((await call(updateMailbox, { as: "other", method: "PATCH", params: { id: ACCOUNT }, body: { label: "Mine now" } })).status).toBe(404);
    expect((await call(updateMailbox, { as: "other", method: "PATCH", params: { id: ACCOUNT }, body: { isDefault: true } })).status).toBe(404);
    expect((await call(removeMailbox, { as: "other", method: "DELETE", params: { id: ACCOUNT }, body: { confirm: "me@mycompany.test" } })).status).toBe(404);
    expect((await runAs(tokenFor("other"), () => requireAccount())).id).toBe(OTHER);
    expect(await listMailboxes(db, USER)).toMatchObject([{ id: ACCOUNT, label: null, isDefault: true }]);
    expect((await call(listAccounts, { as: "other" })).json).toMatchObject({ selectedId: OTHER, mailboxes: [{ id: OTHER }] });
  });

  it("a session row pointed at someone else's mailbox still serves only the caller's own", async () => {
    // Even if the stored selection were tampered with, membership decides.
    await db.query("update sessions set selected_mailbox_id = $1 where user_id = $2", [ACCOUNT, OTHER_USER]);
    expect((await runAs(tokenFor("other"), () => requireAccount())).id).toBe(OTHER);
    expect((await findSession(db, tokenFor("other")))?.mailbox?.id).toBe(OTHER);
  });
});

describe("several mailboxes for one person", () => {
  const add = (email: string, as: "web" | "other" = "web") => call(addMailbox, { as, body: { email } });

  it("adds a test mailbox, switches this session to it, and keeps the data apart", async () => {
    await addRule(db, ACCOUNT, "First mailbox rule");
    const added = await add("Second@MyCompany.test");
    expect(added.status).toBe(200);
    expect(added.json.mailbox).toMatchObject({ email: "second@mycompany.test", provider: "sandbox", isDefault: false });
    const second = added.json.mailbox.id as string;
    expect((await call(listAccounts)).json).toMatchObject({ selectedId: second, mailboxes: [{ id: ACCOUNT, isDefault: true }, { id: second }] });
    // The routes now act on the new mailbox: it has no rules, and a new rule lands in it.
    expect((await call(listRules)).json.rules).toEqual([]);
    const made = await call(createRule, { body: VALID_RULE });
    expect((await db.query("select mail_account_id from rules where id = $1", [made.json.id]))[0].mail_account_id).toBe(second);

    // Switching back shows the first mailbox again.
    expect((await call(selectMailbox, { body: { id: ACCOUNT } })).json).toEqual({ ok: true, selectedId: ACCOUNT });
    expect((await call(listRules)).json.rules.map((rule: { name: string }) => rule.name)).toEqual(["First mailbox rule"]);
  });

  it("remembers the choice per session: another browser of the same person keeps its own", async () => {
    const second = (await add("second@mycompany.test")).json.mailbox.id as string;
    const otherBrowser = await createSession(db, { userId: USER, method: "dev" });
    expect((await runAs(otherBrowser.token, () => requireAccount())).id).toBe(ACCOUNT); // the default
    expect((await runAs(tokenFor("web"), () => requireAccount())).id).toBe(second);
    await call(selectMailbox, { as: { token: otherBrowser.token }, body: { id: second } });
    await call(selectMailbox, { body: { id: ACCOUNT } });
    expect((await runAs(otherBrowser.token, () => requireAccount())).id).toBe(second);
    expect((await runAs(tokenFor("web"), () => requireAccount())).id).toBe(ACCOUNT);
  });

  it("refuses a bad address, a taken address and an unknown mailbox", async () => {
    for (const body of [{}, { email: "nope" }, { email: 5 }]) expect((await call(addMailbox, { body })).status).toBe(400);
    expect((await add("me@mycompany.test")).status).toBe(409); // already this person's sandbox address
    expect((await add("them@elsewhere.test")).status).toBe(409); // someone else's
    expect((await call(selectMailbox, { body: { id: "acct_missing" } })).status).toBe(404);
    expect((await call(selectMailbox, { body: {} })).status).toBe(400);
    expect(await db.query("select 1 from mail_accounts")).toHaveLength(2);
  });

  it("does not offer test mailboxes in production unless the operator allows them", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await add("second@mycompany.test")).status).toBe(403);
    vi.stubEnv("ALLOW_SANDBOX_MAILBOX", "1");
    expect((await add("second@mycompany.test")).status).toBe(200);
  });

  it("renames a mailbox for this person and changes the default", async () => {
    const second = (await add("second@mycompany.test")).json.mailbox.id as string;
    expect((await call(updateMailbox, { method: "PATCH", params: { id: second }, body: { label: "  Side project  " } })).json.mailbox.label).toBe("Side project");
    expect((await call(updateMailbox, { method: "PATCH", params: { id: second }, body: { label: null } })).json.mailbox.label).toBeNull();
    for (const body of [{}, { label: "x".repeat(61) }, { isDefault: false }, { email: "new@address.test" }]) {
      expect((await call(updateMailbox, { method: "PATCH", params: { id: second }, body })).status).toBe(400);
    }
    expect((await call(updateMailbox, { method: "PATCH", params: { id: second }, body: { isDefault: true } })).status).toBe(200);
    expect((await listMailboxes(db, USER)).map((mailbox) => [mailbox.id, mailbox.isDefault])).toEqual([[second, true], [ACCOUNT, false]]);
    // A new sign-in opens with the new default.
    const fresh = await createSession(db, { userId: USER, method: "dev" });
    expect((await runAs(fresh.token, () => requireAccount())).id).toBe(second);
  });

  it("removes a mailbox with everything stored for it, only after the address is typed", async () => {
    const second = (await add("second@mycompany.test")).json.mailbox.id as string;
    await addRule(db, second, "Doomed");
    await addAction(db, second);
    await addRule(db, ACCOUNT, "Kept");
    for (const body of [{}, { confirm: "yes" }, { confirm: "me@mycompany.test" }]) {
      expect((await call(removeMailbox, { method: "DELETE", params: { id: second }, body })).status).toBe(400);
    }
    expect(await db.query("select 1 from mail_accounts where id = $1", [second])).toHaveLength(1);

    const result = await call(removeMailbox, { method: "DELETE", params: { id: second }, body: { confirm: " Second@mycompany.test " } });
    expect(result.status).toBe(200);
    expect(result.json.rows).toBeGreaterThan(0);
    for (const table of ["mail_accounts where id", "rules where mail_account_id", "decisions where mail_account_id", "sandbox_messages where mail_account_id", "mailbox_members where mailbox_id"]) {
      expect(await db.query(`select 1 from ${table} = $1`, [second]), table).toHaveLength(0);
    }
    expect(await db.query("select name from rules")).toEqual([{ name: "Kept" }]);
    // The session that was looking at it falls back to the remaining mailbox.
    expect((await runAs(tokenFor("web"), () => requireAccount())).id).toBe(ACCOUNT);
    expect((await call(removeMailbox, { method: "DELETE", params: { id: second }, body: { confirm: "second@mycompany.test" } })).status).toBe(404);
  });

  it("keeps one default when the default mailbox is removed, and copes with having none left", async () => {
    const second = (await add("second@mycompany.test")).json.mailbox.id as string;
    await call(removeMailbox, { method: "DELETE", params: { id: ACCOUNT }, body: { confirm: "me@mycompany.test" } });
    expect(await listMailboxes(db, USER)).toMatchObject([{ id: second, isDefault: true }]);
    await call(removeMailbox, { method: "DELETE", params: { id: second }, body: { confirm: "second@mycompany.test" } });
    expect((await call(listAccounts)).json).toEqual({ mailboxes: [], selectedId: null });
    expect(await findSession(db, tokenFor("web"))).toMatchObject({ user: { id: USER }, mailbox: null });
    // A mailbox added afterwards becomes the default by itself.
    const again = await add("fresh@mycompany.test");
    expect(again.json.mailbox.isDefault).toBe(true);
  });

  it("gives every mail account its owner as a member, however it was inserted", async () => {
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_direct', $1, 'sandbox', 'direct@mycompany.test')", [USER]);
    expect((await listMailboxes(db, USER)).map((mailbox) => mailbox.id)).toEqual([ACCOUNT, "acct_direct"]);
    expect((await listMailboxes(db, OTHER_USER)).map((mailbox) => mailbox.id)).toEqual([OTHER]);
  });
});

describe("where switching mailbox lands", () => {
  it("keeps the screen, but never a detail page of the old mailbox or a screen the new one does not have", () => {
    const cases: [string, string, string][] = [
      ["/rules", "sandbox", "/rules"], ["/rules/rule_1", "composio", "/rules"], ["/mail/compose/outbox", "composio", "/mail/compose/outbox"], ["/activity/dec_1", "sandbox", "/activity"],
      ["/developers/keys/key_1", "sandbox", "/developers"], ["/sandbox", "sandbox", "/sandbox"], ["/sandbox", "composio", "/"], ["/", "sandbox", "/"],
    ];
    for (const [from, provider, to] of cases) expect(screenAfterSwitch(from, provider), from).toBe(to);
  });
});
