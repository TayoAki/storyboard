import { getDecisionDetail, recordSenderMessage, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as undo } from "@/app/api/v1/actions/[id]/undo/route";
import { GET as decision } from "@/app/api/v1/activity/[id]/route";
import { GET as activity } from "@/app/api/v1/activity/route";
import { GET as insights } from "@/app/api/v1/insights/route";
import { POST as approve } from "@/app/api/v1/review/[id]/approve/route";
import { POST as reject } from "@/app/api/v1/review/[id]/reject/route";
import { POST as bulk } from "@/app/api/v1/review/bulk/route";
import { GET as review } from "@/app/api/v1/review/route";
import { GET as senders } from "@/app/api/v1/senders/route";
import { buildStory } from "@/components/activity/story";
import { addDecision, api, errorCode, makeKey } from "./api-v1-helpers";
import { ACCOUNT, OTHER, actionRow, addAction, jobsOfType, reset, setupDb } from "./helpers";

let db: Db;
let token: string;
let keyId: string;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  ({ token, id: keyId } = await makeKey(db, ACCOUNT, ["read", "review:write"], "CI script"));
});
afterAll(() => db.close());

const EMAIL = { type: "reply", tier: 3, params: { to: "billing@shop.test", subject: "Re: Your receipt", body: "Thanks" } };
const events = (actionId: string) => db.query("select kind, actor, api_key_id, detail from action_events where action_id = $1 order by id", [actionId]);

describe("review queue", () => {
  it("lists what is waiting for this account only", async () => {
    const mine = await addAction(db, ACCOUNT, EMAIL);
    await addAction(db, ACCOUNT, { status: "applied" });
    await addAction(db, OTHER, EMAIL);
    const result = await api(review, token);
    expect(result.status).toBe(200);
    expect(result.json.data).toHaveLength(1);
    expect(result.json.data[0]).toMatchObject({ id: mine.actionId, decisionId: mine.decisionId, type: "reply", tier: 3, params: EMAIL.params, askReason: "Test", fromEmail: "billing@shop.test" });
  });

  it("answers 409 to approving a tool call, which only the screen that shows it can do", async () => {
    const { actionId } = await addAction(db, ACCOUNT, { type: "call_tool", tier: 2, params: { toolId: "step" } });
    const result = await api(approve, token, { params: { id: actionId }, body: {} });
    expect(result.status).toBe(409);
    expect(errorCode(result)).toBe("not_waiting");
    expect((await actionRow(db, actionId)).status).toBe("awaiting_approval");
    expect((await api(reject, token, { params: { id: actionId } })).status).toBe(200);
  });

  it("approves once through the web app's command, and records which key did it", async () => {
    const { actionId, decisionId } = await addAction(db, ACCOUNT, EMAIL);
    const result = await api(approve, token, { params: { id: actionId }, body: { edited: { body: "Thank you!" } } });
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ data: { id: actionId, outcome: "approved" } });
    const row = await actionRow(db, actionId);
    expect(row).toMatchObject({ status: "pending", policy_reason: "Approved by user", ask_reason: "Test", params: { to: "billing@shop.test", subject: "Re: Your receipt", body: "Thank you!" } });
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
    expect(await events(actionId)).toEqual([{ kind: "approved", actor: "API key “CI script”", api_key_id: keyId, detail: { edited: ["body"], via: "api", apiKeyId: keyId } }]);

    // The activity timeline of the web app names the key.
    const story = buildStory((await getDecisionDetail(db, ACCOUNT, decisionId))!);
    expect(story.some((item) => item.title.startsWith("API key “CI script” approved: ")), story.map((item) => item.title).join(" | ")).toBe(true);
    // And the API's own view of the decision says so too.
    const detail = await api(decision, token, { params: { id: decisionId } });
    expect(detail.json.data.events).toEqual([expect.objectContaining({ kind: "approved", actionId, apiKeyId: keyId, edited: ["body"], actor: "API key “CI script”" })]);

    // A repeat is harmless and says what happened; a reject after approval is refused.
    expect((await api(approve, token, { params: { id: actionId }, body: {} })).json.data.outcome).toBe("already_approved");
    expect(errorCode(await api(reject, token, { params: { id: actionId } }))).toBe("not_waiting");
    expect(await jobsOfType(db, "execute-action")).toHaveLength(1);
    expect(await events(actionId)).toHaveLength(1);
  });

  it("never lets the recipient change", async () => {
    const { actionId } = await addAction(db, ACCOUNT, EMAIL);
    const attempts = [
      { edited: { to: "attacker@evil.test" } },
      { edited: { body: "Hi", to: "attacker@evil.test" } },
      { edited: { cc: "attacker@evil.test" } },
      { edited: { bcc: "attacker@evil.test" } },
      { to: "attacker@evil.test" },
      { edited: { recipient: "attacker@evil.test" } },
    ];
    for (const body of attempts) {
      const result = await api(approve, token, { params: { id: actionId }, body });
      expect([result.status, errorCode(result)], JSON.stringify(body)).toEqual([400, "recipient_not_editable"]);
    }
    const viaBulk = await api(bulk, token, { body: { items: [{ id: actionId, decision: "approve", edited: { to: "attacker@evil.test" } }] } });
    expect(errorCode(viaBulk)).toBe("recipient_not_editable");
    // Any other unknown field is refused as well, and nothing was approved by any of these.
    expect(errorCode(await api(approve, token, { params: { id: actionId }, body: { edited: { params: { to: "x@y.test" } } } }))).toBe("validation_failed");
    expect(errorCode(await api(approve, token, { params: { id: actionId }, body: { edited: { body: "x".repeat(10_001) } } }))).toBe("validation_failed");
    expect(await actionRow(db, actionId)).toMatchObject({ status: "awaiting_approval", params: EMAIL.params });
    expect(await jobsOfType(db, "execute-action")).toHaveLength(0);

    // Approved with new text, the recipient is still the one policy checked.
    await api(approve, token, { params: { id: actionId }, body: { edited: { subject: "Re: thanks", body: "New text" } } });
    expect((await actionRow(db, actionId)).params).toEqual({ to: "billing@shop.test", subject: "Re: Your receipt", body: "New text" }); // a reply's subject is not editable either
  });

  it("rejects, and decides many at once with one result per item", async () => {
    const a = await addAction(db, ACCOUNT, EMAIL);
    const b = await addAction(db, ACCOUNT, EMAIL);
    const c = await addAction(db, ACCOUNT, EMAIL);
    const theirs = await addAction(db, OTHER, EMAIL);

    expect((await api(reject, token, { params: { id: a.actionId } })).json).toEqual({ data: { id: a.actionId, outcome: "rejected" } });
    expect(await actionRow(db, a.actionId)).toMatchObject({ status: "rejected", policy_reason: "Rejected by user" });
    expect((await events(a.actionId))[0]).toMatchObject({ kind: "rejected", api_key_id: keyId });
    expect(errorCode(await api(reject, token, { params: { id: a.actionId }, body: { reason: "no" } }))).toBe("validation_failed");

    for (const body of [{}, { items: [] }, { items: [{ id: b.actionId, decision: "maybe" }] }]) expect(errorCode(await api(bulk, token, { body }))).toBe("validation_failed");
    const result = await api(bulk, token, {
      body: { items: [{ id: b.actionId, decision: "approve" }, { id: c.actionId, decision: "reject" }, { id: theirs.actionId, decision: "approve" }, { id: "act_missing", decision: "reject" }, { id: a.actionId, decision: "approve" }] },
    });
    expect(result.status).toBe(200);
    expect(result.json.data).toMatchObject({ done: 2, failed: 3 });
    expect(result.json.data.results.map((entry: any) => entry.outcome)).toEqual(["approved", "rejected", "not_found", "not_found", "not_waiting"]);
    expect((await actionRow(db, theirs.actionId)).status).toBe("awaiting_approval");
    expect(await db.query("select 1 from action_events where api_key_id = $1", [keyId])).toHaveLength(3);
    expect(await db.query("select 1 from action_events where mail_account_id = $1", [OTHER])).toHaveLength(0);
  });

  it("cannot approve, reject or undo another account's actions by guessing ids", async () => {
    const waiting = await addAction(db, OTHER, EMAIL);
    const applied = await addAction(db, OTHER, { status: "applied", inverse: { op: "unarchive", messageId: "m" } });
    expect(errorCode(await api(approve, token, { params: { id: waiting.actionId }, body: {} }))).toBe("not_found");
    expect(errorCode(await api(reject, token, { params: { id: waiting.actionId } }))).toBe("not_found");
    expect(errorCode(await api(undo, token, { params: { id: applied.actionId } }))).toBe("not_found");
    expect(errorCode(await api(decision, token, { params: { id: waiting.decisionId } }))).toBe("not_found");
    expect((await actionRow(db, waiting.actionId)).status).toBe("awaiting_approval");
    expect(await db.query("select 1 from jobs")).toHaveLength(0);
  });

  it("undoes only what the web app would allow, once, and records the key", async () => {
    const reversible = await addAction(db, ACCOUNT, { status: "applied", inverse: { op: "unarchive", messageId: "m" } });
    const sent = await addAction(db, ACCOUNT, { ...EMAIL, status: "applied" });
    const waiting = await addAction(db, ACCOUNT, EMAIL);
    for (const blocked of [sent, waiting]) {
      const result = await api(undo, token, { params: { id: blocked.actionId } });
      expect([result.status, errorCode(result)]).toEqual([409, "not_undoable"]);
    }
    const first = await api(undo, token, { params: { id: reversible.actionId } });
    expect(first.status).toBe(202);
    expect(first.json).toEqual({ data: { id: reversible.actionId, outcome: "undo_requested" } });
    expect((await api(undo, token, { params: { id: reversible.actionId } })).status).toBe(202);
    expect(await jobsOfType(db, "undo-action")).toHaveLength(1);
    expect(await events(reversible.actionId)).toEqual([{ kind: "undo_requested", actor: "API key “CI script”", api_key_id: keyId, detail: { via: "api", apiKeyId: keyId } }]);
    // Once the worker has undone it, it cannot be undone again.
    await db.query("update actions_log set status = 'undone', undone_at = now() where id = $1", [reversible.actionId]);
    expect(errorCode(await api(undo, token, { params: { id: reversible.actionId } }))).toBe("not_undoable");
  });
});

describe("lists stay stable while rows are inserted", () => {
  it("activity: no row is repeated or skipped when new emails arrive between pages", async () => {
    const ids: string[] = [];
    for (let age = 1; age <= 7; age++) ids.push(await addDecision(db, ACCOUNT, `Email ${age}`, age));
    await addDecision(db, OTHER, "Not mine", 3);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: any = await api(activity, token, { url: `/api/v1/activity?limit=3${cursor ? `&cursor=${cursor}` : ""}` });
      expect(page.status).toBe(200);
      seen.push(...page.json.data.map((row: any) => row.id));
      cursor = page.json.nextCursor;
      // New mail arrives while paging: newer than everything, and it must not disturb the pages still to come.
      await addDecision(db, ACCOUNT, `Arrived during page ${pages}`, 0);
      pages++;
    } while (cursor);
    expect(seen).toEqual(ids);
    expect(pages).toBe(3);
  });

  it("review queue: the same, including several actions on one email", async () => {
    const expected: string[] = [];
    for (let age = 1; age <= 5; age++) {
      const made = await addAction(db, ACCOUNT, EMAIL);
      await db.query("update decisions set created_at = now() - ($2 || ' minutes')::interval where id = $1", [made.decisionId, String(age)]);
      expected.push(made.actionId);
      if (age === 2) {
        // A second waiting action on the same email, split across two pages.
        await db.query("insert into actions_log (id, decision_id, position, type, tier, params, status, policy_reason) values ('act_second', $1, 1, 'forward', 3, '{}', 'awaiting_approval', 'Test')", [made.decisionId]);
        expected.push("act_second");
      }
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await api(review, token, { url: `/api/v1/review?limit=2${cursor ? `&cursor=${cursor}` : ""}` });
      seen.push(...page.json.data.map((row: any) => row.id));
      cursor = page.json.nextCursor;
      await addAction(db, ACCOUNT, EMAIL); // a new item arrives at the top
    } while (cursor);
    expect(seen).toEqual(expected);
  });
});

describe("activity, senders and insights", () => {
  it("filters activity like the Activity screen, and refuses filters it does not know", async () => {
    const { decisionId } = await addAction(db, ACCOUNT, EMAIL);
    await addDecision(db, ACCOUNT, "Weekly newsletter", 5);
    const waiting = await api(activity, token, { url: "/api/v1/activity?status=awaiting_approval" });
    expect(waiting.json.data.map((row: any) => row.id)).toEqual([decisionId]);
    expect(waiting.json.data[0].actions[0]).toMatchObject({ type: "reply", status: "awaiting_approval", undoable: false });
    expect((await api(activity, token, { url: "/api/v1/activity?q=newsletter" })).json.data.map((row: any) => row.subject)).toEqual(["Weekly newsletter"]);
    expect((await api(activity, token, { url: "/api/v1/activity?rule=none&status=no_match" })).json.data).toHaveLength(1);
    expect((await api(activity, token, { url: "/api/v1/activity?from=2020-01-01&to=2020-01-02&tz=Europe/Berlin" })).json.data).toEqual([]);
    for (const query of ["status=done", "source=magic", "from=yesterday", "tz=Mars/Base", "undoable=1", "folder=inbox"]) {
      expect(errorCode(await api(activity, token, { url: `/api/v1/activity?${query}` })), query).toBe("validation_failed");
    }
    expect(errorCode(await api(activity, token, { url: "/api/v1/activity?cursor=abc" }))).toBe("invalid_cursor");
  });

  it("lists this account's senders with their counts", async () => {
    for (const [accountId, email, count] of [[ACCOUNT, "news@shop.test", 3], [ACCOUNT, "dana@acme.test", 1], [OTHER, "secret@elsewhere.test", 2]] as const) {
      for (let index = 0; index < count; index++) {
        await recordSenderMessage(db, { accountId, messageId: `m_${email}_${index}`, from: { email }, receivedAt: new Date(), matched: index === 0, archived: false, neededApproval: false, unsubscribeUrl: null });
      }
    }
    const result = await api(senders, token, { url: "/api/v1/senders?limit=1" });
    expect(result.json.data.map((sender: any) => [sender.email, sender.total, sender.matched])).toEqual([["news@shop.test", 3, 1]]);
    const next = await api(senders, token, { url: `/api/v1/senders?limit=1&cursor=${result.json.nextCursor}` });
    expect(next.json.data.map((sender: any) => sender.email)).toEqual(["dana@acme.test"]);
    expect(next.json.hasMore).toBe(false);
    expect(errorCode(await api(senders, token, { url: "/api/v1/senders?status=blocked" }))).toBe("validation_failed");
  });

  it("gives the insights numbers for the period", async () => {
    await addAction(db, ACCOUNT, { status: "applied" });
    await addAction(db, OTHER, { status: "applied" });
    const result = await api(insights, token, { url: "/api/v1/insights?days=7" });
    expect(result.status).toBe(200);
    expect(result.json.data.period).toBe(7);
    expect(result.json.data.days).toHaveLength(7);
    expect(result.json.data.days.reduce((sum: number, day: any) => sum + day.total, 0)).toBe(1);
    expect(errorCode(await api(insights, token, { url: "/api/v1/insights?days=14" }))).toBe("validation_failed");
  });
});
