import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addComment, changeConversation, editComment, deleteComment, ensureConversation, exportAccountData, gatherMailFacts, getAccount, listComments, listMentions, mailReaderFor, memberAccess, requestSaveDraft, requestSendDraft,
  runUntilEmpty, type Actor, type Db,
} from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { collectDraftContext } from "../src/hooks";
import { ACCOUNT, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, sent, setupDb } from "./harness";

/** Internal comments can never become part of an email, a prompt or another export. A marked word is put in every comment and then looked for everywhere. */
const SECRET = "zebrafinch-9f3a";
let db: Db;
let owner: Actor;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("insert into users (id, email, name) values ('u_noor', 'noor@team.test', 'Noor')");
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ('u_noor', $1, 'member')", [ACCOUNT]);
  owner = (await memberAccess(db, "user_test", ACCOUNT))!;
});
afterAll(() => db.close());

async function commentOn(threadId: string) {
  expect(await ensureConversation(db, (await getAccount(db, ACCOUNT))!, threadId)).toBe(true);
  const made = await addComment(db, owner, { threadId, body: `Do not tell them: ${SECRET}. We would accept half.`, mentions: ["u_noor"] });
  if (!made.ok) throw new Error(made.error);
  return made.id;
}

describe("a comment stays inside the team", () => {
  it("through drafts, replies, forwards, a hand-written email, the assistant's facts and the export", async () => {
    const asked: unknown[] = [];
    const planner = fakePlanner({ draftReply: (async (...args: unknown[]) => { asked.push(args); return { body: "Thank you, we will answer soon.", tokensIn: 1, tokensOut: 1 }; }) as never });
    const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });
    const first = await deliver(db, { from: "dana@acme.test", subject: "The offer", body: "What would you accept?", threadId: "deal" });
    await drain();
    await commentOn("deal");
    await changeConversation(db, ACCOUNT, "deal", { assigneeId: "u_noor", status: "waiting" });

    // Everything that writes or sends, on the same conversation, after the comment.
    await addRule(db, { name: "Draft", conditions: { subject: "draft" }, trustLevel: "auto_all", actions: [{ type: "draft_reply" }] });
    await addRule(db, { name: "Answer", conditions: { subject: "answer" }, trustLevel: "auto_all", actions: [{ type: "reply", params: { body: "Received." } }] });
    await addRule(db, { name: "Pass on", conditions: { subject: "pass on" }, trustLevel: "auto_all", actions: [{ type: "forward", params: { to: "partner@firm.test" } }] });
    for (const subject of ["Please draft", "Please answer", "Please pass on"]) await deliver(db, { from: "dana@acme.test", subject, body: "Still waiting.", threadId: "deal" });
    await drain();
    expect(asked).toHaveLength(1);
    const saved = await requestSaveDraft(db, { accountId: ACCOUNT, draft: { to: ["dana@acme.test"], subject: "Re: The offer", body: "Let us talk.", inReplyToMessageId: first } });
    await drain();
    const [batch] = await db.query("select draft_id from mailbox_batches where id = $1", [(saved as { batchId: string }).batchId]);
    await requestSendDraft(db, { accountId: ACCOUNT, draftId: batch.draft_id });
    await drain();
    // Whatever the rules allowed to go out, plus the one sent by hand.
    expect((await sent(db)).length).toBeGreaterThanOrEqual(1);

    expect(JSON.stringify(asked)).not.toContain(SECRET);
    const account = (await getAccount(db, ACCOUNT))!;
    const reader = mailReaderFor(db, account);
    // The reader is what replies, forwards, prints and prompts are built from.
    expect(JSON.stringify([await reader.getThread("deal"), await reader.listThreads({ view: "all", query: SECRET })])).not.toContain(SECRET);
    expect(await collectDraftContext({ engine: engineFor(db, planner), account, message: await reader.getMessage(first) }) ?? "").not.toContain(SECRET);
    expect(JSON.stringify(await gatherMailFacts(db, ACCOUNT, `What did we say about ${SECRET} and "the offer" to dana@acme.test?`))).not.toContain(SECRET);

    // In the whole database the word is in one table: the comments.
    const data = (await exportAccountData(db, ACCOUNT))!;
    expect(Object.entries(data.tables).filter(([, rows]) => JSON.stringify(rows).includes(SECRET)).map(([table]) => table)).toEqual(["team_comments"]);
    expect(data.sources.team_mentions).toBeDefined(); // reached by its foreign key, so it is exported and deleted too
  });

  it("the log says that there was a comment, not what it said; deleting one removes the words", async () => {
    await deliver(db, { from: "dana@acme.test", subject: "The offer", body: "Hello", threadId: "deal" });
    const id = await commentOn("deal");
    expect(await listMentions(db, ACCOUNT, "u_noor")).toHaveLength(1);
    const noor = (await memberAccess(db, "u_noor", ACCOUNT))!;
    expect(await editComment(db, noor, id, { body: "Changed by someone else" })).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await deleteComment(db, noor, id)).toMatchObject({ ok: false, code: "not_allowed" });
    expect(await addComment(db, owner, { threadId: "deal", body: "Hi", mentions: ["u_stranger"] })).toMatchObject({ ok: false, code: "invalid" });
    expect((await deleteComment(db, owner, id)).ok).toBe(true);
    expect(await listComments(db, ACCOUNT, "deal")).toMatchObject([{ id, deleted: true, body: "", mentions: [] }]);
    expect(JSON.stringify(await exportAccountData(db, ACCOUNT))).not.toContain(SECRET);
    expect(await listMentions(db, ACCOUNT, "u_noor")).toEqual([]);
  });

  it("no code outside the team's own screens can read one", () => {
    const root = fileURLToPath(new URL("../../..", import.meta.url));
    function* files(dir: string): Generator<string> {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) yield* files(path);
        else if (/\.(ts|tsx|mjs)$/.test(name)) yield path;
      }
    }
    const readers = [...files(join(root, "apps")), ...files(join(root, "packages"))]
      .map((path) => relative(root, path))
      .filter((path) => !path.includes("/test/") && /team_comments|\b(listComments|listMentions|addComment|editComment)\b/.test(readFileSync(join(root, path), "utf8")));
    expect(readers.sort()).toEqual([
      "apps/web/app/api/team/comments/[id]/route.ts",
      "apps/web/app/api/team/conversations/[threadId]/comments/route.ts",
      "apps/web/app/team/conversations/[threadId]/page.tsx",
      "apps/web/app/team/mentions/page.tsx",
      "apps/web/app/team/mine/page.tsx",
      "packages/db/src/account-closure.ts", // takes the name of a deleted person off theirs; reads no text
      "packages/db/src/team/comments.ts",
      "packages/db/src/team/conversations.ts", // counts them
      "packages/db/src/team/sample.ts",
    ]);
  });
});
