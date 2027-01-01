import { companyOfMailbox, companyPeople, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as company from "@/app/api/company/[id]/route";
import * as invitations from "@/app/api/company/[id]/invitations/route";
import * as invitation from "@/app/api/company/[id]/invitations/[invitationId]/route";
import * as leave from "@/app/api/company/[id]/leave/route";
import * as person from "@/app/api/company/[id]/people/[personId]/route";
import * as select from "@/app/api/company/[id]/select/route";
import * as transfer from "@/app/api/company/[id]/transfer/route";
import * as accept from "@/app/api/company/invitations/accept/route";
import * as start from "@/app/api/company/route";
import * as accounts from "@/app/api/accounts/route";
import { featureUsed } from "@/lib/auth/features";
import { billingEnv } from "../../../packages/db/test/billing-world";
import { ACCOUNT, call, callProxy, callThroughProxy, OTHER_USER, reset, setupDb, USER } from "./helpers";

let db: Db;
let COMPANY = "";
const off = () => { for (const key of Object.keys(billingEnv())) delete process.env[key]; };
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); off(); COMPANY = (await companyOfMailbox(db, ACCOUNT))!; });
afterAll(async () => { off(); await db.close(); });
const post = (module: { POST: any }, path: string, options: object) => callThroughProxy(module.POST, { path, method: "POST", ...options });

describe("the company's routes", () => {
  it("lead from an invitation to a colleague with a mailbox of their own, without one before", async () => {
    await db.query("delete from mail_accounts where user_id = $1", [OTHER_USER]);
    const made = await post(invitations, `/api/company/${COMPANY}/invitations`, { params: { id: COMPANY }, body: { role: "member" } });
    expect([made.status, made.json.token]).toEqual([200, expect.stringMatching(/^[\w-]{43}$/)]);
    expect((await callProxy({ path: `/invite/company/${made.json.token}`, as: "other" })).passed).toBe(true);
    expect((await callProxy({ path: "/company", as: "other" })).passed).toBe(true);
    expect((await callProxy({ path: "/billing", as: "other" })).passed).toBe(true);
    expect((await post(accept, "/api/company/invitations/accept", { body: { token: made.json.token }, as: "other" })).status).toBe(200);
    const added = await call(accounts.POST, { body: { email: "colleague@mycompany.test" }, as: "other" });
    expect(added.status).toBe(200);
    const people = await companyPeople(db, COMPANY);
    expect(people.map((entry) => [entry.id, entry.role, entry.mailboxes.map((box) => box.email)])).toEqual([[USER, "owner", [expect.any(String)]], [OTHER_USER, "member", ["colleague@mycompany.test"]]]);
  });

  it("change a name, a role and the owner, for those who may", async () => {
    await db.query("insert into organization_members (organization_id, user_id, role) values ($1, $2, 'member')", [COMPANY, OTHER_USER]);
    const named = (name: string, as: "web" | "other" = "web") => call(company.PATCH, { params: { id: COMPANY }, body: { name }, as });
    expect([(await named("Bright Ltd")).status, (await named("Mine", "other")).status, (await named("  ")).status]).toEqual([200, 403, 400]);
    const role = (as: "web" | "other") => call(person.PATCH, { params: { id: COMPANY, personId: OTHER_USER }, body: { role: "admin" }, as });
    expect([(await role("other")).status, (await role("web")).status]).toEqual([403, 200]);
    await db.query("update sessions set created_at = now() - interval '1 hour' where user_id = $1", [USER]);
    const hand = () => call(transfer.POST, { params: { id: COMPANY }, body: { userId: OTHER_USER } });
    expect((await hand()).json.confirm).toBe("sign_in");
    await db.query("update sessions set created_at = now() where user_id = $1", [USER]);
    expect((await hand()).status).toBe(200);
    expect((await call(person.DELETE, { params: { id: COMPANY, personId: OTHER_USER } })).status).toBe(403);
  });

  it("start another one, and look at it and back", async () => {
    const made = await call(start.POST, { body: { name: "Second firm" } });
    expect(made.status).toBe(200);
    expect((await call(select.POST, { params: { id: COMPANY }, body: {} })).status).toBe(200);
    expect((await call(select.POST, { params: { id: made.json.id }, body: {}, as: "other" })).status).toBe(404);
  });
});

it("somebody of another company changes nothing here, whatever they name", async () => {
  const made = await call(invitations.POST, { params: { id: COMPANY }, body: { role: "member" } });
  const tries: [string, any, object, unknown?][] = [
    ["DELETE", invitation, { invitationId: made.json.id }], ["POST", leave, {}, {}], ["POST", transfer, {}, { userId: OTHER_USER }],
    ["PATCH", person, { personId: OTHER_USER }, { role: "admin" }], ["DELETE", person, { personId: USER }],
  ];
  for (const [method, module, params, body] of tries) {
    for (const id of [COMPANY, "invented"]) {
      const answer = await call(module[method], { method, params: { id, ...params }, body, as: "other" });
      expect([answer.status, answer.json.error], method).toEqual([404, "That company was not found."]);
    }
    expect((await call(module[method], { method, params: { id: COMPANY, ...params }, body, as: "nobody" })).status).toBe(401);
  }
  // An invitation of this company, named through one's own.
  const own = (await companyOfMailbox(db, "acct_other"))!;
  expect((await call(invitation.DELETE, { params: { id: own, invitationId: made.json.id }, as: "other" })).status).toBe(404);
  expect((await call(invitation.DELETE, { params: { id: COMPANY, invitationId: made.json.id } })).status).toBe(200);
});

describe("what a plan leaves out", () => {
  const plans = (features?: string[]) => [{ id: "free", name: "Test free", price: "nothing", default: true, ...(features ? { features } : {}) }, { id: "small", name: "Test small", price: "test amount", stripePrice: "price_small" }];
  const WRITES = { voice: "/api/voice/hear", digests: "/api/digest", chat: "/api/channels", filing: "/api/projects/scan", recorder: "/api/meetings/recordings" } as const;
  it("is refused at the door with a way to get it; looking and deleting are not", async () => {
    Object.assign(process.env, billingEnv(plans([])));
    for (const [feature, path] of Object.entries(WRITES)) {
      const answer = await callProxy({ path, method: "POST" });
      expect([answer.status, feature], path).toEqual([402, feature]);
      expect((await callProxy({ path })).passed, path).toBe(true);
      expect((await callProxy({ path, method: "DELETE" })).passed, path).toBe(true);
    }
    Object.assign(process.env, billingEnv(plans(["voice"])));
    expect((await callProxy({ path: WRITES.voice, method: "POST" })).passed).toBe(true);
    expect((await callProxy({ path: WRITES.digests, method: "POST" })).status).toBe(402);
    Object.assign(process.env, billingEnv(plans()));
    for (const path of Object.values(WRITES)) expect((await callProxy({ path, method: "POST" })).passed, path).toBe(true);
  });
  it("a running recording can be finished, and a neighbour's address is not caught", () => {
    expect([featureUsed("POST", "/api/meetings/m_1/record"), featureUsed("POST", "/api/meetings/recordings/r_1/finish"), featureUsed("PUT", "/api/projects/p_1"), featureUsed("POST", "/api/voicemail")]).toEqual(["recorder", null, null, null]);
  });
});
