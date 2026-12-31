import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerDeps } from "@app/core";
import {
  createFact, createLabRun, createSandboxStore, createSavedReply, decideStyleRun, getDraftContextForDecision, getPlaygroundRun, getStyleRun, getWritingProfile, listDraftContexts,
  listFacts, listSavedReplies, requestPlaygroundRun, requestStyleLearning, runUntilEmpty, saveWritingProfile, setSavedReplyArchived, updateAccountSettings,
  type Db,
} from "@app/db";
import { configureStyleLearning } from "../src/features/drafting";
import { ACCOUNT, actionsFor, addRule, decisionFor, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterEach(() => { configureStyleLearning(null); vi.restoreAllMocks(); });
afterAll(() => db.close());

const drain = (planner: PlannerDeps = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
const draftRule = () => addRule(db, { name: "Questions", conditions: { subject: "question" }, actions: [{ type: "draft_reply", params: { guidance: "Be brief" } }] });

/** A planner that records what draftReply was given. */
function recordingPlanner() {
  const seen: { subject: string; guidance: string | undefined; context: string | undefined }[] = [];
  const planner = fakePlanner({
    draftReply: async (message, guidance, context) => {
      seen.push({ subject: message.subject, guidance, context });
      return { body: context ? "Styled reply." : "Plain reply.", usage: { model: "stub", tokensIn: 30, tokensOut: 10 } };
    },
  });
  return { planner, seen };
}

async function library() {
  await saveWritingProfile(db, ACCOUNT, { yourName: "Sam Rivera", company: "Rivera Plumbing", signOff: "Cheers,", formality: "relaxed", neverSay: "Never promise a date.", signature: "Sam Rivera\nRivera Plumbing" });
  const hours = await createSavedReply(db, ACCOUNT, { title: "Opening hours", body: "Hi {{first_name}},\n\nWe are open Monday to Friday, 9 to 5.\n\n{{my_name}}", tags: ["hours"], useWhen: "someone asks when we are open" });
  const refund = await createSavedReply(db, ACCOUNT, { title: "Refund policy", body: "Returns within 30 days get a full refund.", tags: ["returns"] });
  const openFact = await createFact(db, ACCOUNT, { title: "Opening hours", body: "Monday to Friday 9:00 to 17:00." });
  const guarded = await createFact(db, ACCOUNT, { title: "Wholesale discount", body: "Trade customers get 15% off orders over 50 units.", onlyIfAsked: true });
  return { hours, refund, openFact, guarded };
}

describe("draft context from the profile, saved replies and facts", () => {
  it("reaches draftReply in three named sections, built from the user's settings and not from the email", async () => {
    const { hours, openFact } = await library();
    await draftRule();
    const id = await deliver(db, { from: "dana@acme.test", subject: "A question", body: "Hello, when are you open? MARKER-FROM-EMAIL" });
    const { planner, seen } = recordingPlanner();
    await drain(planner);

    expect(seen).toHaveLength(1);
    const context = seen[0]!.context!;
    expect(seen[0]!.guidance).toBe("Be brief");
    expect(context.indexOf("[writing-profile]")).toBe(0);
    expect(context.indexOf("[saved-replies]")).toBeGreaterThan(0);
    expect(context.indexOf("[facts]")).toBeGreaterThan(context.indexOf("[saved-replies]"));
    expect(context).toContain("Write as: Sam Rivera, Rivera Plumbing.");
    expect(context).toContain("Never say or promise any of this: Never promise a date.");
    expect(context).toContain("Sam Rivera\nRivera Plumbing");
    expect(context).toContain(`1. "Opening hours" (use when: someone asks when we are open)`);
    expect(context).toContain("Hi [sender's first name],\n\nWe are open Monday to Friday, 9 to 5.\n\nSam Rivera");
    expect(context).toContain("- Opening hours: Monday to Friday 9:00 to 17:00.");
    expect(context).toContain("state nothing of that kind that is not written there");
    // Nothing unrelated, nothing held back, and no text taken from the email.
    expect(context).not.toContain("Refund policy");
    expect(context).not.toContain("Wholesale");
    expect(context).not.toMatch(/MARKER-FROM-EMAIL|dana/i);
    expect(context.length).toBeLessThanOrEqual(6000);

    // The draft was saved, and what it was given is on record against the decision.
    expect((await actionsFor(db, id))[0]).toMatchObject({ type: "draft_reply", status: "applied", params: { body: "Styled reply." } });
    const decision = await decisionFor(db, id);
    const record = await getDraftContextForDecision(db, ACCOUNT, decision.id);
    expect(record).toMatchObject({ profileUsed: true, subject: "A question" });
    expect(record!.items.map((item) => [item.kind, item.id])).toEqual([["reply", hours.id], ["fact", openFact.id]]);
    expect(record!.items[0]!.matched).toEqual(["opening"]); // the word as the user wrote it; "open" and "opening" are one word
    // Usage counts come from those records.
    expect((await listSavedReplies(db, ACCOUNT)).map((reply) => [reply.title, reply.draftUses])).toEqual([["Opening hours", 1], ["Refund policy", 0]]);
    expect((await listFacts(db, ACCOUNT)).map((entry) => [entry.title, entry.draftUses])).toEqual([["Opening hours", 1], ["Wholesale discount", 0]]);
    // The record keeps no email text.
    const stored = JSON.stringify(await db.query("select * from draft_context_uses")) + JSON.stringify(await db.query("select * from draft_context_items"));
    expect(stored).not.toMatch(/MARKER-FROM-EMAIL|when are you open/i);
  });

  it("holds back a 'do not share unless asked' fact until the email asks for it by name", async () => {
    const { guarded } = await library();
    await draftRule();
    const { planner, seen } = recordingPlanner();
    await deliver(db, { from: "a@x.test", subject: "question one", body: "We are a wholesale business and place orders of 50 units." });
    await deliver(db, { from: "b@x.test", subject: "question two", body: "Can I order 50 units as a trade customer?" });
    await deliver(db, { from: "c@x.test", subject: "question three", body: "Do you offer a wholesale discount?" });
    await drain(planner);

    const bySubject = Object.fromEntries(seen.map((call) => [call.subject, call.context ?? ""]));
    expect(bySubject["question one"]).not.toContain("15% off");
    expect(bySubject["question two"]).not.toContain("15% off");
    expect(bySubject["question three"]).toContain("Share the following only if the email asks for exactly this, and then only what was asked:\n- Wholesale discount: Trade customers get 15% off orders over 50 units.");
    const uses = await listDraftContexts(db, ACCOUNT, { itemId: guarded.id });
    expect(uses.map((use) => use.subject)).toEqual(["question three"]);
  });

  it("a failing provider does not block drafting", async () => {
    await library();
    await draftRule();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.query("alter table writing_profiles rename to writing_profiles_gone");
    try {
      const id = await deliver(db, { from: "dana@acme.test", subject: "A question", body: "When are you open?" });
      const { planner, seen } = recordingPlanner();
      await drain(planner);
      expect(seen).toEqual([{ subject: "A question", guidance: "Be brief", context: undefined }]);
      expect(await decisionFor(db, id)).toMatchObject({ status: "applied" });
      expect((await db.query("select count(*)::int as n from sandbox_messages where kind = 'draft'"))[0].n).toBe(1);
      expect(await db.query("select 1 from draft_context_uses")).toEqual([]);
    } finally {
      await db.query("alter table writing_profiles_gone rename to writing_profiles");
    }
  });

  it("supplies nothing when the profile is switched off, when nothing is set up, or when a reply is archived", async () => {
    await draftRule();
    const { planner, seen } = recordingPlanner();
    await deliver(db, { from: "a@x.test", subject: "question, nothing set up", body: "When are you open?" });
    await drain(planner);
    const { hours } = await library();
    await setSavedReplyArchived(db, ACCOUNT, hours.id, true);
    await deliver(db, { from: "a@x.test", subject: "question, archived reply", body: "When are you open?" });
    await drain(planner);
    await saveWritingProfile(db, ACCOUNT, { enabled: false });
    await deliver(db, { from: "a@x.test", subject: "question, switched off", body: "When are you open?" });
    await drain(planner);

    expect(seen.map((call) => call.subject)).toEqual(["question, nothing set up", "question, archived reply", "question, switched off"]);
    expect(seen[0]!.context).toBeUndefined();
    expect(seen[1]!.context).toContain("[writing-profile]");
    expect(seen[1]!.context).not.toContain("[saved-replies]");
    expect(seen[1]!.context).toContain("[facts]");
    expect(seen[2]!.context).toBeUndefined();
    expect((await listDraftContexts(db, ACCOUNT)).map((use) => use.subject)).toEqual(["question, archived reply"]);
  });

  it("with several matching rules, one draft is written and recorded; a dropped draft is not recorded", async () => {
    await library();
    await addRule(db, { name: "Fixed answer", conditions: { subject: "question" }, actions: [{ type: "reply", params: { body: "We got it." } }], continueMatching: true });
    await draftRule();
    const { planner, seen } = recordingPlanner();
    const id = await deliver(db, { from: "a@x.test", subject: "question", body: "When are you open?" });
    await drain(planner);
    expect((await actionsFor(db, id)).map((action) => [action.type, action.status])).toContainEqual(["draft_reply", "skipped"]);
    expect(seen).toEqual([]);
    expect(await listDraftContexts(db, ACCOUNT)).toEqual([]);
  });

  it("another account's profile, replies and facts never reach a draft", async () => {
    await db.query("insert into users (id, email) values ('u_other', 'other@elsewhere.test')");
    await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_else', 'u_other', 'sandbox', 'other@elsewhere.test')");
    await saveWritingProfile(db, "acct_else", { yourName: "Someone Else" });
    await createSavedReply(db, "acct_else", { title: "Opening hours", body: "THEIR-REPLY" });
    await createFact(db, "acct_else", { title: "Opening hours", body: "THEIR-FACT" });
    await draftRule();
    const { planner, seen } = recordingPlanner();
    await deliver(db, { from: "a@x.test", subject: "question", body: "What are your opening hours?" });
    await drain(planner);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.context).toBeUndefined();
  });

  it("a dry run in the test lab gets the context but is not counted as a use", async () => {
    await library();
    await draftRule();
    const { planner, seen } = recordingPlanner();
    const run = await createLabRun(db, ACCOUNT, { kind: "custom", email: { from: "dana@acme.test", subject: "A question", authPass: true, body: "When are you open?" } });
    expect(run).toHaveProperty("id");
    await drain(planner);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.context).toContain("[saved-replies]");
    expect(await db.query("select 1 from draft_context_uses")).toEqual([]);
    expect((await listSavedReplies(db, ACCOUNT)).every((reply) => reply.draftUses === 0)).toBe(true);
  });
});

describe("try a draft", () => {
  it("writes the draft with and without the profile, lists what was supplied, and keeps no email", async () => {
    const { hours, openFact } = await library();
    const { planner, seen } = recordingPlanner();
    const runId = await requestPlaygroundRun(db, { accountId: ACCOUNT, guidance: "Short and friendly", email: { fromName: "Dana", fromEmail: "dana@acme.test", subject: "Hours", body: "When are you open? PASTED-MARKER" } });
    expect(await getPlaygroundRun(db, ACCOUNT, runId)).toMatchObject({ status: "working", withProfile: null });
    await drain(planner);

    const run = (await getPlaygroundRun(db, ACCOUNT, runId))!;
    expect(run).toMatchObject({ status: "ready", withProfile: "Styled reply.", withoutProfile: "Plain reply.", error: null });
    expect(run.supplied.profile).toBe(true);
    expect(run.supplied.replies.map((item) => item.id)).toEqual([hours.id]);
    expect(run.supplied.facts.map((item) => item.id)).toEqual([openFact.id]);
    expect(run.contextChars).toBeGreaterThan(100);
    expect(seen.map((call) => [call.guidance, Boolean(call.context)])).toEqual([["Short and friendly", false], ["Short and friendly", true]]);
    // The pasted email is gone once the job has finished; a trial is not a use; no mailbox change.
    const [row] = await db.query("select email, tokens_in, model from drafting_playground_runs where id = $1", [runId]);
    expect(row).toEqual({ email: null, tokens_in: 60, model: "stub" });
    expect(JSON.stringify(await db.query("select * from drafting_playground_runs"))).not.toContain("PASTED-MARKER");
    expect(await db.query("select 1 from draft_context_uses")).toEqual([]);
    expect(await db.query("select 1 from sandbox_messages")).toEqual([]);
    expect(await getPlaygroundRun(db, "acct_someone_else", runId)).toBeNull();
  });

  it("makes one call when there is nothing to compare, and reports a failure in plain words", async () => {
    const { planner, seen } = recordingPlanner();
    const same = await requestPlaygroundRun(db, { accountId: ACCOUNT, email: { fromName: null, fromEmail: "a@x.test", subject: "Hi", body: "When are you open?" } });
    await drain(planner);
    expect(seen).toHaveLength(1);
    expect(await getPlaygroundRun(db, ACCOUNT, same)).toMatchObject({ status: "ready", withProfile: "Plain reply.", withoutProfile: "Plain reply.", contextChars: 0 });

    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = await requestPlaygroundRun(db, { accountId: ACCOUNT, email: { fromName: null, fromEmail: "a@x.test", subject: "Hi", body: "Hello" } });
    await drain(fakePlanner({ draftReply: async () => { throw new Error("Model request failed (429): slow down"); } }));
    const failed = await getPlaygroundRun(db, ACCOUNT, failing);
    expect(failed).toMatchObject({ status: "failed", error: "The AI service is busy or over its limit. Wait a moment and try again." });
    expect((await db.query("select email from drafting_playground_runs where id = $1", [failing]))[0].email).toBeNull();
  });

  it("does not call a model once the account's daily AI budget is used up", async () => {
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into decisions (id, mail_account_id, message_id, thread_id, from_email, subject, reason, status, tokens_in) values ('d1', $1, 'm1', 't1', 'a@x.test', 's', 'r', 'no_match', 5000)", [ACCOUNT]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const planner = fakePlanner();
    const runId = await requestPlaygroundRun(db, { accountId: ACCOUNT, email: { fromName: null, fromEmail: "a@x.test", subject: "Hi", body: "Hello" } });
    await drain(planner);
    expect(planner.calls).toEqual([]);
    expect((await getPlaygroundRun(db, ACCOUNT, runId))!.error).toMatch(/AI budget is used up/);
  });
});

describe("the daily budget counts this feature's own calls", () => {
  it("trial drafts and style readings stop once their own use reaches it", async () => {
    await updateAccountSettings(db, ACCOUNT, { dailyTokenBudget: 1000 });
    await db.query("insert into drafting_playground_runs (id, mail_account_id, status, tokens_in, tokens_out) values ('try_old', $1, 'ready', 900, 200)", [ACCOUNT]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const planner = fakePlanner();
    const trial = await requestPlaygroundRun(db, { accountId: ACCOUNT, email: { fromName: null, fromEmail: "a@x.test", subject: "Hi", body: "Hello" } });
    let modelCalls = 0;
    configureStyleLearning({ baseUrl: "http://model.test/v1", apiKey: "k", model: "m", fetchImpl: (async () => { modelCalls++; return new Response("{}"); }) as typeof fetch });
    const style = (await requestStyleLearning(db, ACCOUNT))!;
    await drain(planner);
    expect(planner.calls).toEqual([]);
    expect(modelCalls).toBe(0);
    expect((await getPlaygroundRun(db, ACCOUNT, trial))!.error).toMatch(/AI budget is used up/);
    expect((await getStyleRun(db, ACCOUNT, style))!.error).toMatch(/AI budget is used up/);
  });
});

describe("learn my style", () => {
  /** Point style learning at a fake model endpoint; returns the request bodies it received. */
  function model(description = "You write short, warm emails. You open with “Hi” and the first name, and sign off “Cheers, Sam”.") {
    const requests: any[] = [];
    configureStyleLearning({
      baseUrl: "http://model.test/v1", apiKey: "k", model: "style-model",
      fetchImpl: (async (_url: any, init: any) => {
        requests.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ description }) } }], usage: { prompt_tokens: 90, completion_tokens: 30 } }), { status: 200 });
      }) as typeof fetch,
    });
    return requests;
  }

  async function sentMail(count: number, body: (index: number) => string) {
    const store = createSandboxStore(db, ACCOUNT);
    for (let i = 0; i < count; i++) {
      await store.insert({
        id: `sent_${i}`, threadId: `t_sent_${i}`, kind: "sent", fromName: null, fromEmail: OWNER, toEmail: `client${i}@acme.test`, subject: `SUBJECT-${i}`,
        body: body(i), labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(Date.now() - i * 60_000),
      });
    }
    // Mail from other people in the same mailbox must never be read as the user's writing.
    await store.insert({
      id: "in_1", threadId: "t_sent_0", kind: "inbound", fromName: "Client", fromEmail: "client0@acme.test", toEmail: OWNER, subject: "Re: SUBJECT-0",
      body: "INBOUND-SECRET text from someone else", labels: [], archived: false, isRead: true, starred: false, authPass: true, createdAt: new Date(),
    });
  }
  const everything = async () => {
    const tables = (await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public' and table_name not in ('sandbox_messages')")).map((row) => row.table_name);
    let dump = "";
    for (const table of tables) dump += JSON.stringify(await db.query(`select * from "${table}"`));
    return dump;
  };

  it("reads sent mail once, sends capped excerpts, and stores only the description, unused until accepted", async () => {
    await sentMail(30, (i) => `Hi Client,\n\nBODY-MARKER-${i} thanks for this, call 020 7946 0958 or sam@rivera.test. ${"Lots more text. ".repeat(80)}\n\nCheers,\nSam\n\nOn Mon, Client wrote:\n> QUOTED-SECRET-${i}`);
    const before = await db.query("select id, kind, body, labels, archived, is_read, starred from sandbox_messages order by id");
    const requests = model();
    const runId = (await requestStyleLearning(db, ACCOUNT))!;
    expect(await requestStyleLearning(db, ACCOUNT)).toBeNull(); // one at a time
    await drain();

    expect(requests).toHaveLength(1);
    const prompt: string = requests[0].messages[1].content;
    expect(requests[0].model).toBe("style-model");
    expect(prompt.split("<<<SENT_EMAIL").length - 1).toBe(10); // 6,000 characters in all, 600 each
    expect(prompt.length).toBeLessThanOrEqual(6000 + 12 * 40);
    expect(prompt).toContain("BODY-MARKER-0 thanks for this, call [number] or [address].");
    expect(prompt).not.toMatch(/QUOTED-SECRET|INBOUND-SECRET|SUBJECT-|client\d|acme\.test|7946/);

    const run = (await getStyleRun(db, ACCOUNT, runId))!;
    expect(run).toMatchObject({ status: "ready", emailsRead: 20, charsSent: 6000, error: null });
    expect(run.description).toContain("sign off “Cheers, Sam”");
    // No email body anywhere outside the mailbox itself, and the mailbox is untouched.
    expect(await everything()).not.toMatch(/BODY-MARKER|QUOTED-SECRET|INBOUND-SECRET|Lots more text/);
    expect(await db.query("select id, kind, body, labels, archived, is_read, starred from sandbox_messages order by id")).toEqual(before);
    // Not used in drafts yet.
    expect((await getWritingProfile(db, ACCOUNT)).learnedStyle).toBeNull();

    // Accepting stores the user's edited text, and drafts then get it.
    expect(await decideStyleRun(db, "acct_someone_else", runId, { outcome: "accepted", description: "x" })).toBe(false);
    expect(await decideStyleRun(db, ACCOUNT, runId, { outcome: "accepted", description: "Short and warm. Signs off “Cheers, Sam”. " })).toBe(true);
    expect((await getWritingProfile(db, ACCOUNT)).learnedStyle).toBe("Short and warm. Signs off “Cheers, Sam”.");
    expect(await decideStyleRun(db, ACCOUNT, runId, { outcome: "discarded" })).toBe(false);
    await draftRule();
    await deliver(db, { from: "dana@acme.test", subject: "A question", body: "Hello?" });
    const { planner, seen } = recordingPlanner();
    await drain(planner);
    expect(seen[0]!.context).toContain("How the user usually writes (from their own sent mail, approved by them): Short and warm. Signs off “Cheers, Sam”.");
  });

  it("discarding removes the description and leaves the profile alone", async () => {
    await sentMail(5, (i) => `Hello,\n\nThanks for the update number ${i}, that works.\n\nBest,\nSam`);
    model("You write briefly.");
    const runId = (await requestStyleLearning(db, ACCOUNT))!;
    await drain();
    expect(await decideStyleRun(db, ACCOUNT, runId, { outcome: "discarded" })).toBe(true);
    expect(await getStyleRun(db, ACCOUNT, runId)).toMatchObject({ status: "discarded", description: null });
    expect((await getWritingProfile(db, ACCOUNT)).learnedStyle).toBeNull();
    expect(await everything()).not.toContain("You write briefly.");
  });

  it("makes no model call when there is too little sent mail, or when the model fails", async () => {
    const requests = model();
    await sentMail(2, () => "ok");
    const few = (await requestStyleLearning(db, ACCOUNT))!;
    await drain();
    expect(requests).toHaveLength(0);
    const run = await getStyleRun(db, ACCOUNT, few);
    expect(run).toMatchObject({ status: "failed", description: null, emailsRead: 2 });
    expect(run!.error).toMatch(/not enough sent mail/);

    vi.spyOn(console, "error").mockImplementation(() => {});
    await db.query("delete from sandbox_messages");
    await sentMail(5, (i) => `Hello,\n\nThanks for the update number ${i}, that works.\n\nBest,\nSam`);
    configureStyleLearning({ baseUrl: "http://model.test/v1", apiKey: "k", model: "m", fetchImpl: (async () => new Response("no", { status: 500 })) as typeof fetch });
    const failing = (await requestStyleLearning(db, ACCOUNT))!;
    await drain();
    expect(await getStyleRun(db, ACCOUNT, failing)).toMatchObject({ status: "failed", description: null, error: "The AI service returned an error (500). Try again in a moment." });
    expect(await everything()).not.toContain("Thanks for the update");
  });
});
