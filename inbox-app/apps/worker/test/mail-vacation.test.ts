import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { absenceLog, blockAddress, claimAbsenceReply, createSandboxStore, currentAbsence, getAbsence, saveAbsence, stopAbsence, type AbsenceInput, type Db } from "@app/db";
import type { MailProvider } from "@app/mail";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, OWNER, reset, sent, setupDb } from "./harness";
import { drain } from "./learning-helpers";

let db: Db;
beforeAll(async () => void (db = await setupDb()));
beforeEach(() => reset(db));
afterAll(() => db.close());

const noModel = { classify: async () => ({ ruleId: null, confidence: 1, reason: "none" }) } as any;
const AWAY: AbsenceInput = { name: "Summer", firstDay: null, lastDay: null, body: "I am away until Monday.", audience: "everyone", dailyCap: 50 };
const away = async (input: Partial<AbsenceInput> = {}) => { const saved = await saveAbsence(db, ACCOUNT, { ...AWAY, ...input }); if (!saved?.ok) throw new Error(JSON.stringify(saved)); return saved.id; };
const mail = async (from: string, extra: Partial<Parameters<typeof deliver>[1]> = {}, wrap?: (provider: MailProvider) => MailProvider) => {
  const id = await deliver(db, { from, subject: "Question", body: "Are you there?", ...extra });
  await drain(db, noModel, wrap);
  return id;
};
const reasons = async (id: string) => (await absenceLog(db, ACCOUNT, id)).skips.map((skip) => skip.reason);

describe("vacation reply", () => {
  it("stops answering when the person who set it up may no longer send", async () => {
    const id = await away();
    await db.query("insert into users (id, email) values ('user_away', 'away@mycompany.test') on conflict do nothing");
    await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('user_away', $1, 'member') on conflict (user_id, mailbox_id) do update set role = 'member'", [ACCOUNT]);
    await db.query("update mail_absences set set_by = 'user_away' where id = $1", [id]);
    await mail("ann@acme.test");
    expect(await sent(db)).toHaveLength(1);
    await db.query("update mailbox_members set role = 'viewer' where user_id = 'user_away'");
    await mail("bob@acme.test");
    expect(await sent(db)).toHaveLength(1);
    expect(await reasons(id)).toEqual(["The person who set it up may no longer send from this mailbox"]);
  });

  it("answers each person once per absence, as an automatic reply, and shows in activity", async () => {
    const id = await away();
    const first = await mail("ann@acme.test");
    await mail("Ann@acme.test");
    await mail("bob@acme.test");
    const out = await sent(db);
    expect(out.map((message) => [message.to_email, message.body, message.headers])).toEqual([
      ["ann@acme.test", AWAY.body, { "Auto-Submitted": "auto-replied" }], ["bob@acme.test", AWAY.body, { "Auto-Submitted": "auto-replied" }],
    ]);
    expect(await reasons(id)).toEqual(["They already had your vacation reply"]);
    expect((await absenceLog(db, ACCOUNT, id)).replies).toMatchObject([{ email: "bob@acme.test", status: "applied" }, { email: "ann@acme.test", status: "applied", messageId: first }]);
    expect(await decisionFor(db, first)).toMatchObject({ status: "applied" });
    expect(await actionsFor(db, first)).toMatchObject([{ type: "reply", tier: 2, status: "applied", rule_name: "Vacation reply", policy_reason: expect.stringContaining("Summer") }]);

    // A new absence: everybody may get one again.
    await stopAbsence(db, ACCOUNT, id);
    await mail("ann@acme.test");
    expect(await sent(db)).toHaveLength(2);
    await away({ name: "Autumn" });
    await mail("ann@acme.test");
    expect(await sent(db)).toHaveLength(3);
  });

  it("never answers lists, machines, unverified senders, strangers to the To line, blocked senders or itself", async () => {
    const id = await away();
    await blockAddress(db, ACCOUNT, "pest@spam.test");
    const cases: [string, Partial<Parameters<typeof deliver>[1]>, string][] = [
      ["news@shop.test", {}, "Sent from an automated address"], ["no-reply@shop.test", {}, "Sent from an automated address"], ["mailer-daemon@mx.test", {}, "Sent from an automated address"], ["postmaster@mx.test", {}, "Sent from an automated address"],
      ["ann@list.test", { headers: { "List-Id": "<dev.list.test>" } }, "Mailing-list email"], ["ann@acme.test", { headers: { Precedence: "bulk" } }, "Mailing-list email"], ["ann@acme.test", { headers: { "List-Unsubscribe": "<https://a.test/u>" } }, "Mailing-list email"],
      ["ann@acme.test", { headers: { "Auto-Submitted": "auto-replied" } }, "Automatic reply (out of office or similar)"], ["ann@acme.test", { headers: { "Auto-Submitted": "auto-generated" } }, "Automatic reply (out of office or similar)"],
      ["ann@acme.test", { authPass: false }, "The sender could not be verified"], ["pest@spam.test", {}, "You blocked this sender"], [OWNER, {}, "It is your own email"],
    ];
    for (const [from, extra, reason] of cases) {
      await mail(from, extra);
      expect((await reasons(id))[0], `${from} ${JSON.stringify(extra)}`).toBe(reason);
    }
    const hidden = "bcc1";
    await createSandboxStore(db, ACCOUNT).insert({ id: hidden, threadId: "tb", kind: "inbound", fromName: null, fromEmail: "ann@acme.test", toEmail: "team@acme.test", subject: "All", body: "x", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date() });
    const { ingestMessageEvent } = await import("@app/db");
    await ingestMessageEvent(db, { accountId: ACCOUNT, provider: "sandbox", eventId: "eb", messageId: hidden, payload: {} });
    await drain(db, noModel);
    expect((await reasons(id))[0]).toBe("It was not addressed to you directly");
    expect(await sent(db)).toEqual([]);
  });

  it("two machines that both answer stop after one email each", async () => {
    await away();
    // The other side answers every mail and does not say that it is a machine.
    for (let round = 0; round < 5; round++) await mail("robot-in-disguise@acme.test", { subject: "Re: Question" });
    expect(await sent(db)).toHaveLength(1);
  });

  it("holds the daily cap, and one reply per person, when many emails are handled at once", async () => {
    const id = await away({ dailyCap: 3 });
    const absence = (await currentAbsence(db, ACCOUNT))!;
    const ids = await Promise.all(Array.from({ length: 12 }, (_, n) => deliver(db, { from: `p${n % 6}@acme.test`, subject: "Q", body: "x" })));
    await db.query("delete from jobs");
    for (const messageId of ids) await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ($1, $2, $3, $3, 'x', 'Q', 'none', 'no_match')", [`d_${messageId}`, ACCOUNT, messageId]);
    const claims = await Promise.all(ids.map((messageId, n) => claimAbsenceReply(db, { accountId: ACCOUNT, absence, email: `p${n % 6}@acme.test`, messageId, subject: "Q" })));
    expect(claims.filter((claim) => claim === "claimed")).toHaveLength(3);
    await Promise.all([drain(db), drain(db)]);
    const out = await sent(db);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((message) => message.to_email)).size).toBe(3);
    expect((await getAbsence(db, ACCOUNT, id))!.replies).toBe(3);
  });

  it("'people I know' means people the user has written to", async () => {
    const id = await away({ audience: "known" });
    await createSandboxStore(db, ACCOUNT).insert({ id: "s1", threadId: "ts", kind: "sent", fromName: null, fromEmail: OWNER, toEmail: "ann@acme.test", subject: "Hi", body: "x", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(Date.now() - 9e8) });
    await mail("stranger@else.test");
    expect(await reasons(id)).toEqual(["You have never written to this person"]);
    await mail("ann@acme.test");
    expect((await sent(db)).filter((message) => message.id !== "s1")).toHaveLength(1);
  });

  it("does not answer twice when a rule answers already, and is not sent again after a failure", async () => {
    const id = await away();
    await addRule(db, { name: "Auto", conditions: { from: "@auto.test" }, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Got it" } }] });
    await mail("x@auto.test");
    expect((await sent(db)).map((message) => message.body)).toEqual(["Got it"]);
    expect(await reasons(id)).toEqual(["One of your rules answers this email"]);
    const broken = (provider: MailProvider) => new Proxy(provider, { get: (target, name) => (name === "reply" ? async () => { throw new Error("refused"); } : (target as any)[name]?.bind?.(target) ?? (target as any)[name]) }) as MailProvider;
    const failed = await mail("ann@acme.test", {}, broken);
    expect(await actionsFor(db, failed)).toMatchObject([{ status: "failed", error: "refused" }]);
    await mail("ann@acme.test");
    expect(await sent(db)).toHaveLength(1);
  });

  it("answers only mail that arrived while away, and stops at once when turned off", async () => {
    const early = await deliver(db, { from: "ann@acme.test", subject: "Before", body: "x" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const id = await away();
    await drain(db, noModel);
    expect((await absenceLog(db, ACCOUNT, id)).skips).toMatchObject([{ messageId: early, reason: "It arrived before you left" }]);
    const later = await deliver(db, { from: "bob@acme.test", subject: "Q", body: "x" });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status) values ('dl', $1, $2, $2, 'x', 'Q', 'none', 'no_match')", [ACCOUNT, later]);
    expect(await claimAbsenceReply(db, { accountId: ACCOUNT, absence: (await currentAbsence(db, ACCOUNT))!, email: "bob@acme.test", messageId: later, subject: "Q" })).toBe("claimed");
    expect(await stopAbsence(db, ACCOUNT, id)).toBe(true);
    await drain(db, noModel);
    expect(await sent(db)).toEqual([]);
    expect(await actionsFor(db, later)).toMatchObject([{ status: "cancelled" }]);
    expect(await stopAbsence(db, ACCOUNT, id)).toBe(false);
  });

  it("keeps absences apart, in the account's own days", async () => {
    await db.query("insert into account_settings (mail_account_id, timezone) values ($1, 'Pacific/Auckland') on conflict (mail_account_id) do update set timezone = excluded.timezone", [ACCOUNT]);
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" });
    const id = await away({ firstDay: day(3), lastDay: day(5) });
    const saved = (await getAbsence(db, ACCOUNT, id))!;
    expect(saved.state).toBe("planned");
    expect(saved.startsAt.toLocaleString("en-GB", { timeZone: "Pacific/Auckland", hour: "2-digit", minute: "2-digit" })).toBe("00:00");
    expect(saved.endsAt!.toLocaleDateString("en-CA", { timeZone: "Pacific/Auckland" })).toBe(day(6));
    expect(await saveAbsence(db, ACCOUNT, { ...AWAY, firstDay: day(5) })).toMatchObject({ ok: false, field: "firstDay" });
    expect(await saveAbsence(db, ACCOUNT, { ...AWAY, firstDay: day(6), lastDay: day(4) })).toMatchObject({ ok: false, field: "lastDay" });
    expect(await saveAbsence(db, ACCOUNT, { ...AWAY, body: " " })).toMatchObject({ ok: false, field: "body" });
    expect(await saveAbsence(db, "acct_x", AWAY, id)).toBeNull();
    expect((await saveAbsence(db, ACCOUNT, { ...AWAY, firstDay: day(6), lastDay: day(8) }))?.ok).toBe(true);
  });
});
