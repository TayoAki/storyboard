import { blockRuleId, coldRuleId, createApiKey, getRule, getRuleSet, listRuleVersions, type Db, type RuleDraft } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PATCH as patchCategory } from "@/app/api/categories/[id]/route";
import { PUT as notifyRule } from "@/app/api/channels/[id]/rules/route";
import { POST as createDigestRoute } from "@/app/api/digest/route";
import { GET as categoryChoices } from "@/app/api/rules/choices/categories/route";
import { DELETE as remove, PATCH as toggle, PUT as replace } from "@/app/api/rules/[id]/route";
import { POST as restoreVersion } from "@/app/api/rules/[id]/versions/[version]/restore/route";
import { POST as bringBack } from "@/app/api/rules/deleted/[id]/restore/route";
import { POST as reorder } from "@/app/api/rules/reorder/route";
import { POST as create } from "@/app/api/rules/route";
import { DELETE as removeSet, GET as readSet, PATCH as toggleSet, PUT as replaceSet } from "@/app/api/rules/sets/[id]/route";
import { GET as listSets, POST as createSet } from "@/app/api/rules/sets/route";
import { DELETE as apiRemove, PATCH as apiToggle } from "@/app/api/v1/rules/[id]/route";
import { POST as apiCreate } from "@/app/api/v1/rules/route";
import { applySuggestion, notesFor, problems, summarize, toPayload } from "@/components/assistant/rule-draft";
import { changedSettings, describeActor } from "@/components/rules/history";
import { ACCOUNT, OTHER, OWNER, VALID_RULE, addRule, call, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const log = async (id: string) => (await listRuleVersions(db, ACCOUNT, id)).reverse().map((entry) => [entry.change, describeActor(entry.actor)]);

describe("who changed a rule", () => {
  it("is the signed-in person for the app's own routes, and the assistant with that person for its suggestions", async () => {
    const other = await addRule(db, ACCOUNT, "Other");
    const { id } = (await call(create, { body: VALID_RULE })).json;
    await call(toggle, { method: "PATCH", params: { id }, body: { enabled: false, via: "assistant" } });
    await call(replace, { method: "PUT", params: { id }, body: { ...VALID_RULE, name: "Bills", via: "assistant" } });
    await call(reorder, { body: { ids: [id, other] } });
    await db.query("update users set name = 'Dana Reyes' where id = 'user_web'");
    await call(remove, { method: "DELETE", params: { id } });
    const assistant = `The assistant, confirmed by ${OWNER}`;
    expect(await log(id)).toEqual([["created", OWNER], ["turned_off", assistant], ["edited", assistant], ["moved", OWNER], ["deleted", "Dana Reyes"]]);
  });

  it("is the API key, by name, for the public API", async () => {
    const { token } = (await createApiKey(db, ACCOUNT, { name: "Zapier", scopes: ["read", "rules:write"] }));
    const headers = { authorization: `Bearer ${token}` };
    const made = await call(apiCreate, { as: "nobody", headers, body: VALID_RULE });
    expect(made.status, made.text).toBe(201);
    const { id } = made.json.data;
    expect((await call(apiToggle, { as: "nobody", headers, method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(200);
    expect((await call(apiRemove, { as: "nobody", headers, method: "DELETE", params: { id } })).status).toBe(200);
    expect(await log(id)).toEqual([["created", "API key “Zapier”"], ["turned_off", "API key “Zapier”"], ["deleted", "API key “Zapier”"]]);
  });
});

describe("rules changed from other screens", () => {
  const FILTER = { name: "Money", enabled: false, sendTime: "08:00", weekdays: [1], timezone: "UTC", sections: ["items"], sendWhenEmpty: false, ruleScope: "chosen" };

  it("are recorded with the person who did it", async () => {
    const id = await addRule(db, ACCOUNT, "Receipts");
    await db.query("insert into notify_channels (id, mail_account_id, kind, name, secret_enc, secret_hint, status) values ('ch_1', $1, 'slack', 'Team', 'x', 'x', 'active')", [ACCOUNT]);
    expect((await call(notifyRule, { method: "PUT", params: { id: "ch_1" }, body: { ruleId: id, on: true } })).status).toBe(200);
    const digest = await call(createDigestRoute, { body: { ...FILTER, ruleIds: [id] } });
    expect(digest.status, digest.text).toBe(200);
    expect(await log(id)).toEqual([["created", "Not recorded who"], ["edited", OWNER], ["digest_added", OWNER]]);
  });

  it("offers the user's categories as choices, and carries a rename into the rule with the reason", async () => {
    const list = await call(categoryChoices);
    expect(list.json.choices).toContainEqual({ value: "Team", label: "Team" });
    expect((await call(categoryChoices, { as: "nobody" })).status).toBe(401);
    const id = await addRule(db, ACCOUNT, "By team", { conditions: { category: "Team" } });
    const [{ id: category }] = await db.query("select id from sender_categories where mail_account_id = $1 and name = 'Team'", [ACCOUNT]);
    expect((await call(patchCategory, { method: "PATCH", params: { id: category }, body: { name: "Colleagues" } })).status).toBe(200);
    expect((await listRuleVersions(db, ACCOUNT, id))[0]).toMatchObject({ change: "edited", actor: { kind: "person", label: OWNER }, reason: "Category “Team” was renamed to “Colleagues”", rule: { conditions: { category: "Colleagues" } } });
  });
});

describe("rules the app keeps", () => {
  it("cannot be saved over, restored or put in a set, and the answer names their screen", async () => {
    for (const [id, screen] of [[coldRuleId(ACCOUNT), "Cold email"], [blockRuleId(ACCOUNT), "Senders"]] as const) {
      await addRule(db, ACCOUNT, screen, { id });
      for (const result of [
        await call(replace, { method: "PUT", params: { id }, body: VALID_RULE }),
        await call(restoreVersion, { method: "POST", params: { id, version: "1" } }),
        await call(createSet, { body: { name: "Holiday", ruleIds: [id] } }),
      ]) {
        expect(result.status).toBe(409);
        expect(result.json.error).toContain(`${screen} screen`);
      }
      expect(await getRule(db, ACCOUNT, id)).toMatchObject({ name: screen });
    }
  });
});

describe("restoring", () => {
  it("brings back a version, and refuses one that does not exist or whose name is taken", async () => {
    const { id } = (await call(create, { body: VALID_RULE })).json;
    await call(replace, { method: "PUT", params: { id }, body: { ...VALID_RULE, name: "Bills" } });
    const restore = (version: string, as: "web" | "other" = "web") => call(restoreVersion, { as, method: "POST", params: { id, version } });
    for (const version of ["0", "3", "x", "1; drop"]) expect((await restore(version)).status).toBe(404);
    expect((await restore("1", "other")).status).toBe(404);
    const taken = await addRule(db, ACCOUNT, "Receipts");
    expect((await restore("1")).status).toBe(409);
    await call(remove, { method: "DELETE", params: { id: taken } });
    expect((await restore("1")).json).toEqual({ ok: true, changed: true });
    expect((await restore("1")).json).toEqual({ ok: true, changed: false });
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({ name: "Receipts" });
  });

  it("brings back a deleted rule once, switched off", async () => {
    const { id } = (await call(create, { body: VALID_RULE })).json;
    const back = (as: "web" | "other" = "web") => call(bringBack, { as, method: "POST", params: { id } });
    expect((await back()).status).toBe(404); // not deleted
    await call(remove, { method: "DELETE", params: { id } });
    expect((await back("other")).status).toBe(404);
    expect((await call(restoreVersion, { method: "POST", params: { id, version: "1" } })).status).toBe(409);
    expect((await back()).json).toEqual({ ok: true, id, name: "Receipts" });
    expect((await back()).status).toBe(404);
    expect(await getRule(db, ACCOUNT, id)).toMatchObject({ enabled: false });
  });

  it("names the settings that differ", async () => {
    const { id } = (await call(create, { body: VALID_RULE })).json;
    await call(replace, { method: "PUT", params: { id }, body: { ...VALID_RULE, conditions: { ...VALID_RULE.conditions, notFrom: "@a.test" }, actions: [{ type: "archive", delayMinutes: 60 }], continueMatching: true } });
    const [after, before] = await listRuleVersions(db, ACCOUNT, id);
    expect(changedSettings(before!.rule, after!.rule)).toEqual(["What it does", "Also check the rules below", "Never from"]);
  });
});

describe("rule set routes", () => {
  it("names what is wrong and stores nothing", async () => {
    const cases: [unknown, string][] = [[{}, "name"], [{ name: "  " }, "name"], [{ name: "A", schedule: { start: "09:00" } }, "schedule"], [{ name: "A", schedule: { from: "2027-13-01" } }, "schedule"], [{ name: "A", ruleIds: "x" }, "ruleIds"]];
    for (const [body, path] of cases) {
      const result = await call(createSet, { body });
      expect(result.status).toBe(400);
      expect(result.json.issues.map((issue: { path: string }) => issue.path)).toContain(path);
    }
    expect((await call(listSets)).json.sets).toEqual([]);
  });

  it("creates, replaces, switches and deletes a set, only for its owner and only with their rules", async () => {
    const mine = await addRule(db, ACCOUNT, "Mine");
    const theirs = await addRule(db, OTHER, "Theirs");
    expect((await call(createSet, { body: { name: "Holiday", ruleIds: [theirs] } })).status).toBe(409);
    const made = await call(createSet, { body: { name: " Holiday ", ruleIds: [mine], schedule: { from: "2026-12-20", weekdays: [0, 1, 2, 3, 4, 5, 6] } } });
    expect(made.status).toBe(200);
    const { id } = made.json;
    expect((await call(createSet, { body: { name: "holiday" } })).status).toBe(409);
    expect((await call(readSet, { params: { id } })).json.set).toMatchObject({ name: "Holiday", schedule: { from: "2026-12-20" }, rules: [{ id: mine }] });

    for (const as of ["other"] as const) {
      expect((await call(readSet, { as, params: { id } })).status).toBe(404);
      expect((await call(replaceSet, { as, method: "PUT", params: { id }, body: { name: "X" } })).status).toBe(404);
      expect((await call(toggleSet, { as, method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(404);
      expect((await call(removeSet, { as, method: "DELETE", params: { id } })).status).toBe(404);
    }
    expect((await call(toggleSet, { method: "PATCH", params: { id }, body: { enabled: "no" } })).status).toBe(400);
    expect((await call(toggleSet, { method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(200);
    expect((await call(replaceSet, { method: "PUT", params: { id }, body: { name: "Leave", enabled: false, ruleIds: [] } })).status).toBe(200);
    expect(await getRuleSet(db, ACCOUNT, id)).toMatchObject({ name: "Leave", enabled: false, schedule: null, rules: [], state: { on: false } });
    expect((await call(removeSet, { method: "DELETE", params: { id } })).status).toBe(200);
    expect((await call(removeSet, { method: "DELETE", params: { id } })).status).toBe(404);
    expect(await getRule(db, ACCOUNT, mine)).not.toBeNull();
  });
});

describe("a change suggested by the assistant", () => {
  const current: RuleDraft = {
    name: "News", enabled: false, kind: "standard", instructions: null, matchMode: "all", trustLevel: "suggest", continueMatching: true, leadSource: null, threadScope: "first", keepConversation: false, answerEveryTime: true,
    conditions: { from: "@news.test", notFrom: "boss@co.test", cc: "@co.test", mailType: "personal", category: "Friends", notSubject: "urgent" },
    actions: [{ type: "label", params: { label: "News" } }, { type: "move_folder", params: { folder: "Reading" }, delayMinutes: 4320, cancelIf: ["replied"] }],
  };

  it("saves every field of the rule it changes, from suggestions stored before and after this was tracked", async () => {
    const { id } = (await call(create, { body: current })).json;
    const suggested: RuleDraft = { ...current, name: "Reading list", enabled: true, continueMatching: undefined, threadScope: undefined, keepConversation: undefined, answerEveryTime: undefined, conditions: { from: "@news.test" }, actions: [current.actions[0]!, { type: "move_folder", params: { folder: "Later" } }] };
    const rule = applySuggestion(current, { rule: suggested, explanation: "", unsure: [] });
    expect(problems(rule)).toEqual([]);
    expect((await call(replace, { method: "PUT", params: { id }, body: toPayload(rule) })).status).toBe(200);
    const { id: _id, position: _position, ...saved } = (await getRule(db, ACCOUNT, id))!;
    expect(saved).toEqual({ ...current, name: "Reading list", actions: [current.actions[0], { ...current.actions[1], params: { folder: "Later" } }] });
  });

  it("is described with its delays and exceptions, and lists what is missing in the API's own words", () => {
    expect(summarize(current)).toContain("move it to the folder “Reading” after 3 days, unless you replied to it by then");
    expect(notesFor(current, ["I guessed the exception boss@co.test. Check it against a real email.", "I guessed the sender @news.test, @x.test. Check it against a real email.", "Other"])).toHaveLength(2);
    expect(summarize(current)).toContain("but never when it is from boss@co.test");
    expect(problems({ ...current, name: "", actions: [{ type: "archive", delayMinutes: Number.NaN }] })).toEqual(expect.arrayContaining(["Give the rule a name.", expect.stringContaining("how long to wait")]));
  });
});
