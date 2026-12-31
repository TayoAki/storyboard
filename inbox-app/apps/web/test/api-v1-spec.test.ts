import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { recordSenderMessage, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { API_ERRORS } from "@/lib/api-v1/errors";
import { buildOpenApi } from "@/lib/api-v1/spec";
import { addDecision, api, makeKey } from "./api-v1-helpers";
import { ACCOUNT, addAction, addRule, addScheduled, call, reset, setupDb, type CallResult } from "./helpers";
import { validate } from "./api-v1-json-schema";

/**
 * Keeps the OpenAPI document honest. It walks the route files under
 * app/api/v1 and the document side by side: every route must be documented,
 * every documented operation must exist, need the scope the document says,
 * and answer in the documented shape (checked against real answers).
 */

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const ROOT = fileURLToPath(new URL("../app/api/v1", import.meta.url));

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : name === "route.ts" ? [path] : [];
  });
}
/** app/api/v1/rules/[id]/route.ts -> /rules/{id} */
const specPath = (file: string) => "/" + relative(ROOT, file).split(sep).slice(0, -1).map((part) => part.replace(/^\[(.+)\]$/, "{$1}")).join("/");

type Handler = ((...args: any[]) => Promise<Response> | Response) & { scope?: string };
const routes = new Map<string, Handler>(); // "get /rules/{id}" -> handler
const spec = buildOpenApi() as any;
const operations: { key: string; method: string; path: string; op: any }[] = Object.entries<any>(spec.paths).flatMap(([path, item]) =>
  Object.entries<any>(item).map(([method, op]) => ({ key: `${method} ${path}`, method, path, op })),
);
const successOf = (op: any) => Object.entries<any>(op.responses).find(([status]) => Number(status) < 300)!;

let db: Db;
beforeAll(async () => {
  db = await setupDb();
  for (const file of routeFiles(ROOT)) {
    const module = await import(/* @vite-ignore */ file);
    for (const method of METHODS) if (typeof module[method] === "function") routes.set(`${method.toLowerCase()} ${specPath(file)}`, module[method]);
    // A route file may export nothing but HTTP methods (and Next's own settings), so nothing can hide beside them.
    expect(Object.keys(module).filter((name) => !(METHODS as readonly string[]).includes(name) && !["dynamic", "runtime", "revalidate", "maxDuration"].includes(name)), file).toEqual([]);
  }
});
beforeEach(() => reset(db));
afterAll(() => db.close());

/** A real, successful call for every operation. Bodies come from the document's own examples where it has one. */
type Fixture = { token: string; rule: string; waiting: string; applied: string; decision: string; scheduled: string };
const SCENARIOS: Record<string, (handler: Handler, fixture: Fixture, example: any) => Promise<CallResult>> = {
  "get /account": (handler, f) => api(handler, f.token),
  "get /rules": (handler, f) => api(handler, f.token, { url: "/api/v1/rules?limit=1" }),
  "post /rules": (handler, f, example) => api(handler, f.token, { body: example, idem: "spec-1" }),
  "get /rules/{id}": (handler, f) => api(handler, f.token, { params: { id: f.rule } }),
  "put /rules/{id}": (handler, f, example) => api(handler, f.token, { method: "PUT", params: { id: f.rule }, body: example }),
  "patch /rules/{id}": (handler, f, example) => api(handler, f.token, { method: "PATCH", params: { id: f.rule }, body: example }),
  "delete /rules/{id}": (handler, f) => api(handler, f.token, { method: "DELETE", params: { id: f.rule } }),
  "post /rules/reorder": async (handler, f) => api(handler, f.token, { body: { ids: (await db.query("select id from rules where mail_account_id = $1 order by position desc", [ACCOUNT])).map((row) => row.id) } }),
  "get /activity": (handler, f) => api(handler, f.token, { url: "/api/v1/activity?limit=2" }),
  "get /activity/{id}": (handler, f) => api(handler, f.token, { params: { id: f.decision } }),
  "get /review": (handler, f) => api(handler, f.token),
  "post /review/{id}/approve": (handler, f, example) => api(handler, f.token, { params: { id: f.waiting }, body: example }),
  "post /review/{id}/reject": (handler, f) => api(handler, f.token, { params: { id: f.waiting } }),
  "post /review/bulk": (handler, f, example) => api(handler, f.token, { body: { items: [{ ...example.items[0], id: f.waiting }, example.items[1]] } }),
  "post /actions/{id}/undo": (handler, f) => api(handler, f.token, { params: { id: f.applied } }),
  "get /scheduled": (handler, f) => api(handler, f.token),
  "post /scheduled/{id}/cancel": (handler, f) => api(handler, f.token, { params: { id: f.scheduled } }),
  "post /scheduled/{id}/reschedule": (handler, f, example) => api(handler, f.token, { params: { id: f.scheduled }, body: example }),
  "get /senders": (handler, f) => api(handler, f.token),
  "get /insights": (handler, f) => api(handler, f.token, { url: "/api/v1/insights?days=30" }),
  "get /openapi.json": (handler) => call(handler),
};

async function fixture(): Promise<Fixture> {
  const { token } = await makeKey(db);
  const rule = await addRule(db, ACCOUNT, "Existing rule");
  await addRule(db, ACCOUNT, "Second rule", { kind: "lead_source", conditions: {}, actions: [], leadSource: { trustedSenders: ["forms@tool.test"], template: { subject: "Hi", body: "Thanks" }, dailyCap: 5 } });
  const waiting = await addAction(db, ACCOUNT, { type: "reply", tier: 3, params: { to: "billing@shop.test", subject: "Re: Your receipt", body: "Thanks" } });
  const applied = await addAction(db, ACCOUNT, { status: "applied", inverse: { op: "unarchive", messageId: "m" } });
  const scheduled = await addScheduled(db, ACCOUNT, { ruleId: rule, ruleName: "Existing rule" });
  await addDecision(db, ACCOUNT, "Newsletter", 3);
  await db.query("update decisions set rule_id = $2, rule_name = 'Existing rule', source = 'static' where id = $1", [applied.decisionId, rule]);
  await recordSenderMessage(db, { accountId: ACCOUNT, messageId: "m_1", from: { email: "news@shop.test", name: "Shop" }, receivedAt: new Date(), unsubscribeUrl: "https://shop.test/unsubscribe", matched: true, archived: true, neededApproval: false });
  return { token, rule, waiting: waiting.actionId, applied: applied.actionId, decision: applied.decisionId, scheduled: scheduled.actionId };
}

describe("the OpenAPI document and the routes agree", () => {
  it("is an OpenAPI 3.1 document served at /api/v1/openapi.json", async () => {
    const served = await call(routes.get("get /openapi.json")!);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toContain("application/json");
    expect(served.json).toEqual(JSON.parse(JSON.stringify(spec)));
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.components.securitySchemes.apiKey).toMatchObject({ type: "http", scheme: "bearer" });
    // Every $ref points at a schema that exists.
    const refs = [...JSON.stringify(spec).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)].map((match) => match[1]!);
    expect(refs.length).toBeGreaterThan(10);
    for (const name of refs) expect(spec.components.schemas[name], name).toBeTruthy();
  });

  it("documents every route, and has no operation without a route", () => {
    expect(routes.size).toBeGreaterThan(15);
    expect([...routes.keys()].sort()).toEqual(operations.map((entry) => entry.key).sort());
  });

  it("has a real call in this test for every documented operation", () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(operations.map((entry) => entry.key).sort());
  });

  it("requires the scope the document says, and refuses without a key in the documented shape", async () => {
    for (const { key, op } of operations) {
      const handler = routes.get(key)!;
      if (op.security.length === 0) {
        expect(handler.scope, key).toBeUndefined();
        continue;
      }
      expect(handler.scope, key).toBe(op["x-required-scope"]);
      const anonymous = await call(handler, { method: key.split(" ")[0]!.toUpperCase(), params: { id: "x" } });
      expect(anonymous.status, key).toBe(401);
      expect(op.responses["401"], key).toBeTruthy();
      expect(validate(spec, op.responses["401"].content["application/json"].schema, anonymous.json), key).toEqual([]);

      // A key with every scope but the one needed is refused with 403.
      const others = (["read", "rules:write", "review:write"] as const).filter((scope) => scope !== handler.scope);
      const { token } = await makeKey(db, ACCOUNT, [...others], `Without ${handler.scope}`);
      const refused = await api(handler, token, { method: key.split(" ")[0]!.toUpperCase(), params: { id: "x" } });
      expect([refused.status, refused.json.error.code], key).toEqual([403, "insufficient_scope"]);
      await db.query("update api_keys set revoked_at = now()");
    }
  });

  for (const { key, method, op } of operations) {
    it(`${key} answers in the documented shape`, async () => {
      const handler = routes.get(key)!;
      const example = op.requestBody?.content["application/json"].example;
      const result = await SCENARIOS[key]!(handler, await fixture(), example);
      const [status, response] = successOf(op);
      expect(result.status, result.text.slice(0, 400)).toBe(Number(status));
      expect(result.headers.get("content-type")).toContain("application/json");
      expect(validate(spec, response.content["application/json"].schema, result.json)).toEqual([]);
      // The documented example body is itself valid against the documented request schema.
      if (example !== undefined) expect(validate(spec, op.requestBody.content["application/json"].schema, example)).toEqual([]);
      if (op.security.length > 0) {
        for (const header of ["x-request-id", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset"]) expect(result.headers.get(header), header).toBeTruthy();
        // Lists really are lists with a cursor.
        // A list must hold something, or the shape of its items would go unchecked.
        if ("nextCursor" in (result.json ?? {})) expect(result.json.data.length, "the fixture has a row for every list").toBeGreaterThan(0);
        if (key === "get /insights") for (const part of ["days", "rules", "actions"]) expect(result.json.data[part].length, part).toBeGreaterThan(0);
        if (key === "get /insights") expect(result.json.data.leads.caps.length).toBeGreaterThan(0);
        if (key === "get /activity/{id}") for (const part of ["actions", "matches"]) expect(result.json.data[part].length, part).toBeGreaterThan(0);
        if (key === "get /activity") for (const part of ["actions", "matches"]) expect(result.json.data.some((row: any) => row[part].length > 0), part).toBe(true);
        expect(method === "get" || op.parameters.some((parameter: any) => parameter.name === "Idempotency-Key"), "writes document Idempotency-Key").toBe(true);
      }
    });
  }

  it("accepts every documented query parameter and refuses undocumented ones", async () => {
    const samples: Record<string, string> = { rule: "none", from: "2026-01-01", to: "2026-01-31", tz: "Europe/Berlin", q: "receipt", limit: "5" };
    const f = await fixture();
    let checked = 0;
    for (const { key, path, op } of operations) {
      const query = (op.parameters ?? []).filter((parameter: any) => parameter.in === "query");
      if (key.split(" ")[0] !== "get" || op.security.length === 0 || path.includes("{id}")) continue;
      for (const parameter of query) {
        if (parameter.name === "cursor") continue;
        const value = samples[parameter.name] ?? parameter.schema.enum?.[0];
        expect(value, `${key} ${parameter.name} needs a sample`).toBeTruthy();
        const result = await api(routes.get(key)!, f.token, { url: `/api/v1${path}?${parameter.name}=${encodeURIComponent(value)}` });
        expect(result.status, `${key}?${parameter.name}=${value}: ${result.text.slice(0, 200)}`).toBe(200);
      }
      if (query.length > 0) {
        const unknown = await api(routes.get(key)!, f.token, { url: `/api/v1${path}?notDocumented=1` });
        expect([unknown.status, unknown.json.error.code], key).toEqual([400, "validation_failed"]);
      }
      checked += query.length;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("lists every error code, each with the status the server uses", () => {
    expect(Object.keys(spec["x-error-codes"]).sort()).toEqual(Object.keys(API_ERRORS).sort());
    const used = new Set(operations.flatMap((entry) => entry.op["x-error-codes"] as string[]));
    for (const [code, entry] of Object.entries(API_ERRORS)) {
      expect(used.has(code), `${code} is not attached to any operation`).toBe(true);
      expect(spec["x-error-codes"][code].status).toBe(entry.status);
    }
    // Each operation documents a response for the status of every code it lists.
    for (const { key, op } of operations) for (const code of op["x-error-codes"] as (keyof typeof API_ERRORS)[]) expect(op.responses[API_ERRORS[code].status], `${key} ${code}`).toBeTruthy();
  });

  it("the shape check itself catches a wrong answer", () => {
    const schema = spec.paths["/rules/{id}"].get.responses["200"].content["application/json"].schema;
    const good = { data: { id: "r", name: "n", enabled: true, kind: "standard", instructions: null, conditions: {}, matchMode: "all", trustLevel: "suggest", continueMatching: false, threadScope: "every", keepConversation: false, answerEveryTime: true, actions: [], leadSource: null, position: 0 } };
    expect(validate(spec, schema, good)).toEqual([]);
    expect(validate(spec, schema, { data: { ...good.data, trustLevel: "always" } })).toHaveLength(1);
    expect(validate(spec, schema, { data: { ...good.data, secret: "x" } })).toHaveLength(1);
    const { position: _gone, ...missing } = good.data;
    expect(validate(spec, schema, { data: missing })).toHaveLength(1);
    expect(validate(spec, schema, { data: { ...good.data, position: "0" } })).toHaveLength(1);
  });
});
