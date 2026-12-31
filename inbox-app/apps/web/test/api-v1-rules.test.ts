import { blockRuleId, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DELETE as remove, GET as getRule, PATCH as patch, PUT as put } from "@/app/api/v1/rules/[id]/route";
import { POST as reorder } from "@/app/api/v1/rules/reorder/route";
import { GET as list, POST as create } from "@/app/api/v1/rules/route";
import { POST as webCreate } from "@/app/api/rules/route";
import { parseRule } from "@/lib/rule-schema";
import { api, errorCode, makeKey } from "./api-v1-helpers";
import { ACCOUNT, OTHER, VALID_RULE, addRule, call, reset, setupDb } from "./helpers";

let db: Db;
let token: string;
let keyId: string;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  ({ token, id: keyId } = await makeKey(db));
});
afterAll(() => db.close());

const ruleNames = async (accountId: string) => (await db.query("select name from rules where mail_account_id = $1 order by position, id", [accountId])).map((row) => row.name);

describe("rules", () => {
  it("creates, reads, replaces, switches off, and deletes a rule", async () => {
    const made = await api(create, token, { body: VALID_RULE });
    expect(made.status).toBe(201);
    expect(made.json.data).toMatchObject({ name: "Receipts", enabled: true, kind: "standard", trustLevel: "auto_reversible", matchMode: "all", position: 0, conditions: { subject: "receipt, invoice" } });
    const id = made.json.data.id;

    expect((await api(getRule, token, { params: { id } })).json.data).toEqual(made.json.data);
    const replaced = await api(put, token, { method: "PUT", params: { id }, body: { ...VALID_RULE, name: "Bills", trustLevel: "suggest" } });
    expect(replaced.json.data).toMatchObject({ id, name: "Bills", trustLevel: "suggest", position: 0 });
    const off = await api(patch, token, { method: "PATCH", params: { id }, body: { enabled: false } });
    expect(off.json.data.enabled).toBe(false);
    expect((await api(patch, token, { method: "PATCH", params: { id }, body: { enabled: "no" } })).status).toBe(400);
    expect((await api(patch, token, { method: "PATCH", params: { id }, body: { enabled: true, name: "x" } })).status).toBe(400);

    const gone = await api(remove, token, { method: "DELETE", params: { id } });
    expect(gone.json).toEqual({ data: { id, deleted: true } });
    expect(errorCode(await api(getRule, token, { params: { id } }))).toBe("not_found");
    // Every write is on record against the key, with what it changed.
    const log = await db.query("select method, status, resource from api_request_log where key_id = $1 and method <> 'GET' and status < 400 order by id", [keyId]);
    expect(log).toEqual([
      { method: "POST", status: 201, resource: `rule:${id}` }, { method: "PUT", status: 200, resource: `rule:${id}` },
      { method: "PATCH", status: 200, resource: `rule:${id}` }, { method: "DELETE", status: 200, resource: `rule:${id}` },
    ]);
  });

  it("refuses bodies that are not JSON, and a second rule with the same name", async () => {
    expect(errorCode(await api(create, token, { raw: "not json" }))).toBe("invalid_json");
    expect(errorCode(await api(create, token, { raw: JSON.stringify(VALID_RULE), headers: { "content-type": "text/plain" } }))).toBe("unsupported_media_type");
    expect(errorCode(await api(create, token, { raw: JSON.stringify({ ...VALID_RULE, instructions: "x".repeat(300_000) }) }))).toBe("payload_too_large");
    expect((await api(create, token, { body: VALID_RULE })).status).toBe(201);
    const again = await api(create, token, { body: VALID_RULE });
    expect([again.status, errorCode(again)]).toEqual([409, "name_taken"]);
  });

  it("validates exactly as the web app does: the same payloads pass and fail, with the same problems", async () => {
    const payloads: unknown[] = [
      VALID_RULE,
      { ...VALID_RULE, name: "Suggest", trustLevel: "suggest" },
      { ...VALID_RULE, name: "All", trustLevel: "auto_all" },
      { ...VALID_RULE, name: "Bad trust", trustLevel: "always" },
      { ...VALID_RULE, name: "Bad trust 2", trustLevel: "AUTO_ALL" },
      { ...VALID_RULE, name: "" },
      { ...VALID_RULE, name: "No actions", actions: [] },
      { ...VALID_RULE, name: "No conditions", conditions: {} },
      { ...VALID_RULE, name: "Bad from", conditions: { from: "not an address" } },
      { ...VALID_RULE, name: "Forward ok", actions: [{ type: "forward", params: { to: "books@mycompany.test" } }] },
      { ...VALID_RULE, name: "Forward none", actions: [{ type: "forward" }] },
      { ...VALID_RULE, name: "Forward two", actions: [{ type: "forward", params: { to: "a@x.test, b@y.test" } }] },
      { ...VALID_RULE, name: "Forward twice", actions: [{ type: "forward", params: { to: "a@x.test" } }, { type: "forward", params: { to: "b@y.test" } }] },
      { ...VALID_RULE, name: "Reply empty", actions: [{ type: "reply", params: { body: " " } }] },
      { ...VALID_RULE, name: "Reply ok", actions: [{ type: "reply", params: { body: "Thanks!", to: "attacker@evil.test" } }] },
      { ...VALID_RULE, name: "Unknown action", actions: [{ type: "send_lead_email" }] },
      { name: "Leads", kind: "lead_source", leadSource: { trustedSenders: ["forms@tool.test"], template: { subject: "Hi {{first_name}}", body: "Thanks {{name}}" }, dailyCap: 20 } },
      { name: "Leads no senders", kind: "lead_source", leadSource: { trustedSenders: [], template: { subject: "Hi", body: "Thanks" }, dailyCap: 20 } },
      { name: "Leads bad sender", kind: "lead_source", leadSource: { trustedSenders: ["anyone"], template: { subject: "Hi", body: "Thanks" }, dailyCap: 20 } },
      { name: "Leads cap", kind: "lead_source", leadSource: { trustedSenders: ["forms@tool.test"], template: { subject: "Hi", body: "Thanks" }, dailyCap: 5000 } },
      { name: "Leads placeholder", kind: "lead_source", leadSource: { trustedSenders: ["forms@tool.test"], template: { subject: "Hi {{phone}}", body: "Thanks" }, dailyCap: 5 } },
      { name: "Leads missing", kind: "lead_source" },
      null, [], "rule", 7,
    ];
    let accepted = 0;
    for (const [index, payload] of payloads.entries()) {
      const expected = parseRule(payload);
      const viaApi = await api(create, token, { body: payload, url: `/api/v1/rules?case=${index}` });
      // The web route gets the same payload for the same account: remove what the API stored first so the names do not collide.
      if (viaApi.status === 201) await db.query("delete from rules where id = $1", [viaApi.json.data.id]);
      const viaWeb = await call(webCreate, { body: payload });
      const label = `payload ${index}: ${JSON.stringify(payload)?.slice(0, 80)}`;
      expect(viaApi.status === 201, label).toBe(expected.ok);
      expect(viaWeb.status === 200, label).toBe(expected.ok);
      if (expected.ok) {
        accepted++;
        // What was stored is the web app's cleaned form: only the parameter each action reads.
        const { position: _p, id: _i, ...stored } = viaApi.json.data;
        expect(stored, label).toEqual({ ...expected.rule, instructions: expected.rule.instructions ?? null, leadSource: expected.rule.leadSource ?? null });
      } else {
        expect([viaApi.status, errorCode(viaApi)], label).toEqual([400, "validation_failed"]);
        expect(viaApi.json.error.issues, label).toEqual(viaWeb.json.issues);
        expect(viaApi.json.error.message, label).toBe(viaWeb.json.error);
      }
    }
    expect(accepted).toBe(6);
    // The same holds for replacing a rule.
    const id = await addRule(db, ACCOUNT, "Existing");
    const refused = await api(put, token, { method: "PUT", params: { id }, body: { ...VALID_RULE, trustLevel: "always" } });
    expect(errorCode(refused)).toBe("validation_failed");
    expect(refused.json.error.issues[0].path).toBe("trustLevel");
    expect((await db.query("select trust_level from rules where id = $1", [id]))[0].trust_level).toBe("auto_reversible");
  });

  it("does not rewrite a rule the app keeps itself, but may switch it off", async () => {
    const id = blockRuleId(ACCOUNT);
    await db.query("update rules set id = $1 where id = $2", [id, await addRule(db, ACCOUNT, "Unsubscribed senders")]);
    const refused = await api(put, token, { method: "PUT", params: { id }, body: VALID_RULE });
    expect([refused.status, errorCode(refused)]).toEqual([409, "managed_rule"]);
    expect((await db.query("select name from rules where id = $1", [id]))[0].name).toBe("Unsubscribed senders");
    expect((await api(patch, token, { method: "PATCH", params: { id }, body: { enabled: false } })).status).toBe(200);
  });

  it("reorders only with the complete list", async () => {
    const a = await addRule(db, ACCOUNT, "A");
    const b = await addRule(db, ACCOUNT, "B");
    const theirs = await addRule(db, OTHER, "Theirs");
    for (const ids of [[a], [a, b, theirs], [a, a]]) expect(errorCode(await api(reorder, token, { body: { ids } }))).toBe("stale_rule_list");
    expect(errorCode(await api(reorder, token, { body: { ids: "a" } }))).toBe("validation_failed");
    expect((await api(reorder, token, { body: { ids: [b, a] } })).json).toEqual({ data: { ids: [b, a] } });
    expect(await ruleNames(ACCOUNT)).toEqual(["B", "A"]);
  });

  it("cannot see or change another account's rules, even with their ids", async () => {
    const theirs = await addRule(db, OTHER, "Theirs");
    await addRule(db, ACCOUNT, "Mine");
    expect((await api(list, token)).json.data.map((rule: any) => rule.name)).toEqual(["Mine"]);
    expect(errorCode(await api(getRule, token, { params: { id: theirs } }))).toBe("not_found");
    expect(errorCode(await api(put, token, { method: "PUT", params: { id: theirs }, body: VALID_RULE }))).toBe("not_found");
    expect(errorCode(await api(patch, token, { method: "PATCH", params: { id: theirs }, body: { enabled: false } }))).toBe("not_found");
    expect(errorCode(await api(remove, token, { method: "DELETE", params: { id: theirs } }))).toBe("not_found");
    const [row] = await db.query("select name, enabled from rules where id = $1", [theirs]);
    expect(row).toEqual({ name: "Theirs", enabled: true });
    // And the other account's key sees only its own.
    const other = await makeKey(db, OTHER);
    expect((await api(list, other.token)).json.data.map((rule: any) => rule.name)).toEqual(["Theirs"]);
  });

  it("pages through rules in order, and refuses a bad limit or cursor", async () => {
    for (const name of ["A", "B", "C", "D", "E"]) await addRule(db, ACCOUNT, name);
    const first = await api(list, token, { url: "/api/v1/rules?limit=2" });
    expect(first.json.data.map((rule: any) => rule.name)).toEqual(["A", "B"]);
    expect(first.json.hasMore).toBe(true);
    const second = await api(list, token, { url: `/api/v1/rules?limit=2&cursor=${first.json.nextCursor}` });
    const third = await api(list, token, { url: `/api/v1/rules?limit=2&cursor=${second.json.nextCursor}` });
    expect([...second.json.data, ...third.json.data].map((rule: any) => rule.name)).toEqual(["C", "D", "E"]);
    expect(third.json).toMatchObject({ nextCursor: null, hasMore: false });
    for (const query of ["limit=0", "limit=101", "limit=abc", "limit=2.5"]) expect(errorCode(await api(list, token, { url: `/api/v1/rules?${query}` }))).toBe("validation_failed");
    expect(errorCode(await api(list, token, { url: "/api/v1/rules?cursor=garbage" }))).toBe("invalid_cursor");
    expect(errorCode(await api(list, token, { url: "/api/v1/rules?page=2" }))).toBe("validation_failed");
  });
});

describe("idempotency", () => {
  it("replays the first answer for the same key and request, with no second effect", async () => {
    const first = await api(create, token, { body: VALID_RULE, idem: "create-1", url: "/api/v1/rules" });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotency-replayed")).toBeNull();
    const retry = await api(create, token, { body: VALID_RULE, idem: "create-1", url: "/api/v1/rules" });
    expect(retry.status).toBe(201);
    expect(retry.json).toEqual(first.json);
    expect(retry.headers.get("idempotency-replayed")).toBe("true");
    expect(await ruleNames(ACCOUNT)).toEqual(["Receipts"]);
    // Without the header the same request is a new one, and the name is taken.
    expect(errorCode(await api(create, token, { body: VALID_RULE, url: "/api/v1/rules" }))).toBe("name_taken");
  });

  it("refuses the same key with a different body or a different path", async () => {
    await api(create, token, { body: VALID_RULE, idem: "k1", url: "/api/v1/rules" });
    const different = await api(create, token, { body: { ...VALID_RULE, name: "Other" }, idem: "k1", url: "/api/v1/rules" });
    expect([different.status, errorCode(different)]).toEqual([422, "idempotency_key_reused"]);
    const elsewhere = await api(reorder, token, { body: VALID_RULE, idem: "k1", url: "/api/v1/rules/reorder" });
    expect(errorCode(elsewhere)).toBe("idempotency_key_reused");
    expect(await ruleNames(ACCOUNT)).toEqual(["Receipts"]);
    expect(errorCode(await api(create, token, { body: VALID_RULE, idem: "bad key with spaces", url: "/api/v1/rules" }))).toBe("invalid_idempotency_key");
  });

  it("keeps keys apart per API key, replays refusals, and makes a second delete harmless", async () => {
    const second = await makeKey(db);
    await api(create, token, { body: VALID_RULE, idem: "shared", url: "/api/v1/rules" });
    const other = await api(create, second.token, { body: { ...VALID_RULE, name: "Second" }, idem: "shared", url: "/api/v1/rules" });
    expect(other.status).toBe(201);

    const refused = await api(create, token, { body: { name: "" }, idem: "bad", url: "/api/v1/rules" });
    const refusedAgain = await api(create, token, { body: { name: "" }, idem: "bad", url: "/api/v1/rules" });
    expect(refusedAgain.status).toBe(400);
    expect(refusedAgain.json).toEqual(refused.json);

    const id = other.json.data.id;
    const gone = await api(remove, token, { method: "DELETE", params: { id }, idem: "del", url: `/api/v1/rules/${id}` });
    const goneAgain = await api(remove, token, { method: "DELETE", params: { id }, idem: "del", url: `/api/v1/rules/${id}` });
    expect([gone.status, goneAgain.status]).toEqual([200, 200]);
    expect(goneAgain.json).toEqual(gone.json);
  });

  it("answers 'in progress' while the first request runs, runs a retry once it is stale, and forgets keys after a day", async () => {
    const hash = async () => (await db.query("select request_hash from api_idempotency where idem_key = 'slow'"))[0]?.request_hash;
    await api(create, token, { body: VALID_RULE, idem: "slow", url: "/api/v1/rules" });
    const stored = await hash();
    await db.query("delete from rules");
    // As if the first request were still running.
    await db.query("update api_idempotency set status = null, response = null where idem_key = 'slow'");
    expect(errorCode(await api(create, token, { body: VALID_RULE, idem: "slow", url: "/api/v1/rules" }))).toBe("idempotency_in_progress");
    await db.query("update api_idempotency set created_at = now() - interval '2 minutes' where idem_key = 'slow'");
    expect((await api(create, token, { body: VALID_RULE, idem: "slow", url: "/api/v1/rules" })).status).toBe(201);
    expect(await hash()).toBe(stored);

    await db.query("update api_idempotency set created_at = now() - interval '25 hours' where idem_key = 'slow'");
    const later = await api(create, token, { body: VALID_RULE, idem: "slow", url: "/api/v1/rules" });
    expect(errorCode(later)).toBe("name_taken"); // run again as a new request, not replayed
    expect(later.headers.get("idempotency-replayed")).toBeNull();
  });
});
