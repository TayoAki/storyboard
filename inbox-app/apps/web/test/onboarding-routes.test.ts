import { listRules, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { POST as start } from "@/app/api/onboarding/start/route";
import { classifyRequest } from "@/lib/auth/access";
import { ACCOUNT, call, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

it("turns answers into rules of one's own mailbox, and writes them in the rules' history", async () => {
  const { status, json } = await call(start, { body: { choices: { receipts: "label", marketing: "archive", reply: "label", cold: "none" } } });
  expect(status).toBe(200);
  expect(json).toMatchObject({ added: ["Receipts", "Marketing", "Questions that need a reply"] });
  expect((await listRules(db, ACCOUNT)).map((rule) => rule.name)).toEqual(["Receipts", "Marketing", "Questions that need a reply"]);
  expect(await listRules(db, OTHER)).toEqual([]);
  expect((await call(start, { body: { drafts: true } })).json).toMatchObject({ on: true });
  expect((await listRules(db, ACCOUNT)).at(-1)!.actions.map((action) => action.type)).toEqual(["label", "draft_reply"]);
});

it("refuses anything else, and hiding what must be seen", async () => {
  for (const body of [{ choices: { nope: "label" } }, { choices: { receipts: "delete" } }, { choices: { security: "archive" } }, { choices: { reply: "archive" } }, { choices: {}, trustLevel: "auto_all" }, {}]) expect((await call(start, { body })).status).toBe(400);
  expect((await call(start, { as: "nobody", body: { drafts: true } })).status).toBe(401);
});

it("needs the right to change rules, unlike the rest of the setup", () => {
  const need = (method: string, path: string) => JSON.stringify(classifyRequest(method, path));
  expect(need("POST", "/api/onboarding/start")).toContain('"rules"');
  expect(need("PATCH", "/api/onboarding")).toContain('"act"');
});
