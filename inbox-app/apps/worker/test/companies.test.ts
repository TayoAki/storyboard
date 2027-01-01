import {
  acceptCompanyInvitation, addSandboxMailbox, cancelPlan, changePlan, companyOfMailbox, companyPeople, companyPlanStatus, companyReport, createInvitation, currentCompany, findSession, createSession, inviteToCompany,
  leaveCompany, leaveTeam, liveSubscription, mailboxHas, memberAccess, myCompanies, previewPlanChange, readCompanyInvitation, removeFromCompany, removeMailbox, revokeCompanyInvitation, runUntilEmpty, selectCompany,
  startCompany, syncCompanyBilling, transferCompany, updateSeats, type Db,
} from "@app/db";
import { setStripe } from "../src/features/billing";
import { sendDailyDigest } from "../src/features/digest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { billingEnv, buy, clientOf, contextFor, deliverEvents, newFake } from "../../../packages/db/test/billing-world";
import type { FakeStripe } from "../../../packages/db/test/fake-stripe";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, reset, setupDb } from "./harness";

/** Companies: who is in one, what that opens and does not, and a bill that follows their number. */
const ME = "user_test";
const PLANS = [
  { id: "free", name: "Test free", price: "nothing", default: true, limits: { people: 1, mailboxes: 2, assistantPerMonth: 5 }, features: [] },
  { id: "team", name: "Test team", price: "test amount", stripePrice: "price_small", perPerson: true, mailboxesPerPerson: 2, extraMailboxPrice: "price_more", extraMailboxText: "a little", trialDays: 7, limits: { assistantPerMonth: 100 }, features: ["digests"] },
  { id: "all", name: "Test all", price: "test amount", stripePrice: "price_big", perPerson: true, mailboxesPerPerson: 1, extraMailboxPrice: "price_most", extraMailboxText: "more" },
];
let db: Db;
let fake: FakeStripe;
let COMPANY = "";
const on = () => Object.assign(process.env, billingEnv(PLANS));
const off = () => { for (const key of Object.keys(billingEnv())) delete process.env[key]; };
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  off();
  await db.query("delete from billing_events");
  await db.query("delete from billing_endings");
  await db.query("delete from organizations where not exists (select 1 from mail_accounts where organization_id = organizations.id)");
  for (const name of ["ann", "bob"]) await db.query("insert into users (id, email, name) values ($1, $2, $3) on conflict do nothing", [`user_${name}`, `${name}@mycompany.test`, name]);
  fake = newFake();
  fake.prices.price_more = { ...fake.prices.price_small!, amount: 300 };
  fake.prices.price_most = { ...fake.prices.price_small!, amount: 700 };
  setStripe(() => clientOf(fake));
  COMPANY = (await companyOfMailbox(db, ACCOUNT))!;
});
afterAll(async () => { off(); setStripe(null); await db.close(); });
const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())));
const by = (userId: string, companyId = COMPANY) => ({ companyId, userId, name: userId });
const person = (name: string) => ({ id: `user_${name}`, email: `${name}@mycompany.test`, name });
async function join(name: string, role = "member") {
  const made = await inviteToCompany(db, { companyId: COMPANY, userId: ME, role });
  if (!made.ok) throw new Error(made.error);
  expect(await acceptCompanyInvitation(db, made.token, person(name))).toEqual({ ok: true, companyId: COMPANY });
}
const mailbox = async (userId: string, email: string, companyId?: string) => {
  const made = await addSandboxMailbox(db, { userId, email, companyId });
  if (!made.ok) throw new Error(made.error);
  return made.mailbox.id;
};
const roles = async () => Object.fromEntries((await companyPeople(db, COMPANY)).map((entry) => [entry.id, entry.role]));

describe("who is in a company", () => {
  it("everybody with a mailbox has one, and the second mailbox goes to the same", async () => {
    expect(await roles()).toEqual({ [ME]: "owner" });
    expect(await companyOfMailbox(db, await mailbox(ME, "second@mycompany.test"))).toBe(COMPANY);
    const ann = await mailbox("user_ann", "ann@mycompany.test");
    expect(await companyOfMailbox(db, ann)).not.toBe(COMPANY);
    expect((await addSandboxMailbox(db, { userId: "user_ann", email: "x@mycompany.test", companyId: COMPANY })).ok).toBe(false);
  });

  it("an invitation opens the company and nobody's mail, once, for the address it names", async () => {
    const made = await inviteToCompany(db, { companyId: COMPANY, userId: ME, role: "admin", email: "Ann@mycompany.test" });
    if (!made.ok) throw new Error(made.error);
    expect(await readCompanyInvitation(db, made.token, person("bob"))).toEqual({ ok: false, reason: "other_address" });
    expect((await acceptCompanyInvitation(db, made.token, person("bob"))).ok).toBe(false);
    expect(await readCompanyInvitation(db, made.token, person("ann"))).toMatchObject({ ok: true, role: "admin", already: false });
    expect((await acceptCompanyInvitation(db, made.token, person("ann"))).ok).toBe(true);
    expect((await acceptCompanyInvitation(db, made.token, person("ann"))).ok).toBe(false);
    expect(await memberAccess(db, "user_ann", ACCOUNT)).toBeNull();
    expect(JSON.stringify(await db.query("select * from organization_invitations"))).not.toContain(made.token);
    // Her own mailbox goes where she is now, and its company admins do not get into it.
    const box = await mailbox("user_ann", "ann@mycompany.test");
    expect([await companyOfMailbox(db, box), await memberAccess(db, ME, box)]).toEqual([COMPANY, null]);
  });

  it("an invitation stops working when withdrawn, or when its maker may not make it any more", async () => {
    await join("ann", "admin");
    const theirs = await inviteToCompany(db, { companyId: COMPANY, userId: "user_ann", role: "member" });
    const mine = await inviteToCompany(db, { companyId: COMPANY, userId: ME, role: "member" });
    if (!theirs.ok || !mine.ok) throw new Error("no invitation");
    expect((await inviteToCompany(db, { companyId: COMPANY, userId: "user_ann", role: "admin" })).ok).toBe(false);
    expect((await revokeCompanyInvitation(db, { companyId: COMPANY, userId: "user_bob", id: mine.id })).ok).toBe(false);
    expect((await revokeCompanyInvitation(db, { companyId: COMPANY, userId: ME, id: mine.id })).ok).toBe(true);
    expect((await removeFromCompany(db, by(ME), "user_ann")).ok).toBe(true);
    for (const { token } of [theirs, mine]) expect(await readCompanyInvitation(db, token, person("bob"))).toEqual({ ok: false, reason: "gone" });
  });

  it("somebody invited to one mailbox is in the company, and out again with it", async () => {
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_ann', $1, 'member')", [ACCOUNT]);
    expect(await roles()).toEqual({ [ME]: "owner", user_ann: "member" });
    expect((await leaveTeam(db, (await memberAccess(db, "user_ann", ACCOUNT))!)).ok).toBe(true);
    expect(await roles()).toEqual({ [ME]: "owner" });
  });

  it("removing takes somebody out of its mailboxes, but never with a mailbox of their own", async () => {
    await join("ann", "admin");
    await join("bob");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_bob', $1, 'member')", [ACCOUNT]);
    expect((await removeFromCompany(db, by("user_bob"), "user_ann")).ok).toBe(false);
    expect((await removeFromCompany(db, by("user_ann"), ME)).ok).toBe(false);
    expect((await removeFromCompany(db, by("user_ann"), "user_bob")).ok).toBe(true);
    expect([await memberAccess(db, "user_bob", ACCOUNT), await roles()]).toEqual([null, { [ME]: "owner", user_ann: "admin" }]);
    await mailbox("user_ann", "ann@mycompany.test");
    expect(await removeFromCompany(db, by(ME), "user_ann")).toMatchObject({ ok: false, error: expect.stringContaining("ann@mycompany.test") });
  });

  it("is never without an owner: handed over by the owner, or passed on when they are gone", async () => {
    await join("ann", "admin");
    expect((await leaveCompany(db, by(ME))).ok).toBe(false);
    expect((await transferCompany(db, by("user_ann"), "user_ann")).ok).toBe(false);
    expect((await transferCompany(db, by(ME), "user_ann")).ok).toBe(true);
    expect(await roles()).toEqual({ [ME]: "admin", user_ann: "owner" });
    await db.query("delete from users where id = 'user_ann'");
    expect(await roles()).toEqual({ [ME]: "owner" });
  });

  it("nobody left, nothing left", async () => {
    await removeMailbox(db, { userId: ME, mailboxId: ACCOUNT });
    expect((await leaveCompany(db, by(ME))).ok).toBe(true);
    expect(await db.query("select 1 from organizations where id = $1", [COMPANY])).toHaveLength(0);
  });

  it("a browser can look at another one, and its figures count only its own mailboxes", async () => {
    const other = await startCompany(db, ME, "  Second   firm ");
    if (!other.ok) throw new Error(other.error);
    const { token } = await createSession(db, { userId: ME, method: "dev", userAgent: "vitest" });
    const session = (await findSession(db, token))!;
    expect((await currentCompany(db, session))!.id).toBe(COMPANY);
    expect(await selectCompany(db, { sessionId: session.id, userId: ME, companyId: other.id })).toBe(true);
    expect(await currentCompany(db, session)).toMatchObject({ id: other.id, name: "Second firm", role: "owner" });
    expect(await selectCompany(db, { sessionId: session.id, userId: "user_bob", companyId: other.id })).toBe(false);
    expect((await myCompanies(db, ME)).map((entry) => entry.id)).toEqual([COMPANY, other.id]);
    expect((await companyReport(db, COMPANY, 30)).map((row) => row.id)).toEqual([ACCOUNT]);
    expect(await companyReport(db, other.id, 30)).toEqual([]);
  });
});

describe("a plan paid per person", () => {
  beforeEach(on);
  const items = (id: string) => fake.subscriptions.get(id)!.items.data.map((item: any) => [item.price.id, item.quantity]);
  async function trial(userId = ME) {
    const id = await buy(await contextFor(db, fake, userId, ACCOUNT, PLANS), fake, "team");
    await deliverEvents(db, fake);
    await drain();
    return id.id as string;
  }

  it("starts with free days, once", async () => {
    const id = await trial();
    expect(fake.subscriptions.get(id)!.status).toBe("trialing");
    expect((await companyPlanStatus(db, COMPANY)).plan.name).toBe("Test team");
    fake.subscriptions.get(id)!.status = "canceled";
    const context = await contextFor(db, fake, ME, ACCOUNT, PLANS);
    await syncCompanyBilling(db, context.stripe, context.setup, COMPANY);
    expect((await buy(await contextFor(db, fake, ME, ACCOUNT, PLANS), fake, "team")).status).toBe("active");
  });

  it("follows the people and the mailboxes, whichever way they come and go", async () => {
    const id = await trial();
    expect(items(id)).toEqual([["price_small", 1]]);
    await join("ann");
    await drain();
    expect(items(id)).toEqual([["price_small", 1]]); // she has no mailbox yet
    const hers = await mailbox("user_ann", "ann@mycompany.test");
    await drain();
    expect(items(id)).toEqual([["price_small", 2]]);
    for (const n of [1, 2, 3]) await mailbox(ME, `more${n}@mycompany.test`);
    await drain();
    expect(items(id)).toEqual([["price_small", 2], ["price_more", 1]]);
    expect(await liveSubscription(db, COMPANY)).toMatchObject({ people: 2, extraMailboxes: 1 });
    await removeMailbox(db, { userId: "user_ann", mailboxId: hers });
    await drain();
    expect(items(id)).toEqual([["price_small", 1], ["price_more", 2]]);
    const context = await contextFor(db, fake, ME, ACCOUNT, PLANS);
    expect(await updateSeats(db, context.stripe, context.setup, COMPANY)).toBe("same");
  });

  it("only who runs the company can make the bill grow", async () => {
    await trial();
    await join("ann");
    await mailbox("user_ann", "ann1@mycompany.test");
    await mailbox("user_ann", "ann2@mycompany.test");
    expect(await addSandboxMailbox(db, { userId: "user_ann", email: "ann3@mycompany.test" })).toMatchObject({ ok: false, error: expect.stringContaining("pays extra") });
    const hers = (await db.query<{ id: string }>("select id from mail_accounts where email = 'ann1@mycompany.test'"))[0]!.id;
    expect(await createInvitation(db, (await memberAccess(db, "user_ann", hers))!, { role: "member" })).toMatchObject({ ok: false, error: expect.stringContaining("pays for every person") });
    expect(await createInvitation(db, (await memberAccess(db, "user_ann", hers))!, { role: "member", email: "test@mycompany.test" })).toBeDefined();
  });

  it("changes to another plan for everybody at once", async () => {
    const id = await trial();
    await mailbox(ME, "b@mycompany.test");
    await mailbox(ME, "c@mycompany.test");
    await drain();
    expect(items(id)).toEqual([["price_small", 1], ["price_more", 1]]);
    const context = await contextFor(db, fake, ME, ACCOUNT, PLANS);
    const shown = await previewPlanChange(context, "all");
    if (!shown.ok) throw new Error(shown.error);
    expect((await changePlan(context, { planId: "all", at: shown.at, dueNow: shown.preview.dueNow })).ok).toBe(true);
    await drain();
    expect(items(id)).toEqual([["price_big", 1], ["price_most", 2]]);
    expect((await cancelPlan(context)).ok).toBe(true);
  });

  it("without it the free plan's limits hold, over all mailboxes", async () => {
    await mailbox(ME, "b@mycompany.test");
    expect(await addSandboxMailbox(db, { userId: ME, email: "c@mycompany.test" })).toMatchObject({ ok: false, error: expect.stringContaining("2 mailboxes") });
    expect(await inviteToCompany(db, { companyId: COMPANY, userId: ME, role: "member" })).toMatchObject({ ok: false, error: expect.stringContaining("1 person") });
  });

  it("a feature the plan leaves out is not run, and its next turn is still planned", async () => {
    expect(await mailboxHas(db, ACCOUNT, "digests")).toBe(false);
    await db.query("insert into digest_definitions (id, mail_account_id, name, enabled) values ('dd_1', $1, 'Daily', true)", [ACCOUNT]);
    const sent: unknown[] = [];
    const engine = { ...engineFor(db, fakePlanner()), providerFor: () => ({ send: async (mail: unknown) => { sent.push(mail); return { messageId: "m" }; } }) } as unknown as Parameters<typeof sendDailyDigest>[0];
    const [row] = await db.query<{ timezone: string }>("select timezone from digest_definitions where id = 'dd_1'");
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: row!.timezone }).format(new Date());
    await sendDailyDigest(engine, { accountId: ACCOUNT, digestId: "dd_1", day });
    expect([sent.length, (await db.query("select 1 from digests")).length, (await db.query("select 1 from jobs where type = 'send-digest' and status = 'queued'")).length > 0]).toEqual([0, 0, true]);
    await trial();
    expect(await mailboxHas(db, ACCOUNT, "digests")).toBe(true);
    expect(await mailboxHas(db, ACCOUNT, "recorder")).toBe(false);
  });
});
