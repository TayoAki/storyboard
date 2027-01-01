import { listRules, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { POST as start } from "@/app/api/onboarding/start/route";
import { classifyRequest } from "@/lib/auth/access";
import { ACCOUNT, call, jobsOfType, OTHER, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

it("turns on what was chosen in one's own mailbox, tries it, and writes it in the rules' history", async () => {
  const { status, json } = await call(start, { body: { templates: ["receipts", "newsletters"], cold: false } });
  expect(status).toBe(200);
  expect(json).toMatchObject({ added: ["Receipts", "Newsletters"], runId: expect.stringMatching(/^lab_/) });
  expect((await listRules(db, ACCOUNT)).map((rule) => rule.name)).toEqual(["Receipts", "Newsletters"]);
  expect(await listRules(db, OTHER)).toEqual([]);
  expect(await jobsOfType(db, "lab-dry-run")).toHaveLength(1);
});

it("refuses anything but starter rules", async () => {
  for (const body of [{ templates: ["nope"], cold: true }, { templates: ["receipts"] }, { templates: ["receipts"], cold: true, trustLevel: "auto_all" }]) expect((await call(start, { body })).status).toBe(400);
  expect((await call(start, { as: "nobody", body: { templates: [], cold: false } })).status).toBe(401);
});

it("needs the right to change rules, unlike the rest of the setup", () => {
  const need = (method: string, path: string) => JSON.stringify(classifyRequest(method, path));
  expect(need("POST", "/api/onboarding/start")).toContain('"rules"');
  expect(need("PATCH", "/api/onboarding")).toContain('"act"');
});
