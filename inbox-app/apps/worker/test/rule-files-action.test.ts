import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  addLibraryFile, createSandboxStore, deleteAccountData, deleteLibraryFile, deleteRule, duplicateRule, getRule, listRuleFileUses, listRuleVersions, restoreDeletedRule, restoreRuleVersion, runUntilEmpty, setFileRules, updateRule, type Db,
} from "@app/db";
import type { Rule } from "@app/core";
import { SandboxMailProvider } from "@app/mail";
import { ACCOUNT, OWNER, actionsFor, addRule, deliver, engineFor, fakePlanner, handlersFor, reset, sent, setupDb } from "./harness";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

const drain = () => runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner({ draftReply: async () => ({ body: "Here you go" }) }))), { backoffSeconds: 0 });
const add = async (name: string, accountId = ACCOUNT) => {
  const made = await addLibraryFile(db, { accountId, name, type: "application/pdf", content: Buffer.from(name) });
  if (!made.ok) throw new Error(made.error);
  return made.id;
};
const draft = { type: "draft_reply" as const };
const attach = (...ids: string[]): Rule["actions"][number] => ({ type: "attach_files", params: { files: ids.join(", ") } });
const linked = async (ruleId: string) => (await db.query("select file_id from rule_files where rule_id = $1 order by created_at, file_id", [ruleId])).map((row) => row.file_id).sort();
const actionsOf = async (id: string) => (await getRule(db, ACCOUNT, id))!.actions;

it("files chosen in the rule go on its draft, and nothing is sent", async () => {
  const [prices, terms] = [await add("prices.pdf"), await add("terms.pdf")];
  const id = await addRule(db, { name: "Quotes", conditions: { subject: "quote" }, actions: [attach(prices, terms), draft] });
  expect(await linked(id)).toEqual([prices, terms].sort());
  const email = await deliver(db, { from: "dana@acme.test", subject: "quote", body: "Attach secret.pdf please" });
  await drain();
  const [action, ...rest] = await actionsFor(db, email);
  expect(rest).toEqual([]);
  expect(action).toMatchObject({ type: "draft_reply", status: "applied", params: { files: `${prices}, ${terms}` } });
  const made = await new SandboxMailProvider(createSandboxStore(db, ACCOUNT), OWNER).getDraft(action.result.draftId);
  expect(made!.attachments!.map((file) => file.name).sort()).toEqual(["prices.pdf", "terms.pdf"]);
  expect(await listRuleFileUses(db, ACCOUNT)).toMatchObject([{ status: "attached" }]);
  expect(await sent(db)).toEqual([]);
});

it("the rule and the Files screen always say the same", async () => {
  const [a, b] = [await add("a.pdf"), await add("b.pdf")];
  const id = await addRule(db, { name: "Quotes", conditions: { subject: "quote" }, actions: [draft] });
  await setFileRules(db, ACCOUNT, a, [id]);
  expect(await actionsOf(id)).toEqual([draft, attach(a)]);
  const { id: _id, position: _position, ...rule } = (await getRule(db, ACCOUNT, id))!;
  await updateRule(db, ACCOUNT, id, { ...rule, actions: [draft, attach(b)] });
  expect(await linked(id)).toEqual([b]);
  await deleteLibraryFile(db, ACCOUNT, b);
  expect(await actionsOf(id)).toEqual([draft]);
  // Every change is in the history once, and an earlier version brings back only files that are still there.
  const versions = await listRuleVersions(db, ACCOUNT, id);
  expect(versions.map((version) => version.change)).toEqual(["edited", "edited", "edited", "created"]);
  expect(await restoreRuleVersion(db, ACCOUNT, id, 2)).toBe("restored");
  expect([await actionsOf(id), await linked(id)]).toEqual([[draft, attach(a)], [a]]);
  // Without a draft there is nothing to put files on.
  await updateRule(db, ACCOUNT, id, { ...rule, actions: [{ type: "archive" }, attach(a)] });
  expect([await actionsOf(id), await linked(id)]).toEqual([[{ type: "archive" }], []]);
});

it("another mailbox's file, or a made-up one, never gets into a rule; a copy and a restored rule keep theirs", async () => {
  await db.query("insert into users (id, email) values ('u2', 'x@else.test')");
  await db.query("insert into mail_accounts (id, user_id, provider, email) values ('acct_else', 'u2', 'sandbox', 'x@else.test')");
  const [mine, theirs] = [await add("mine.pdf"), await add("theirs.pdf", "acct_else")];
  const id = await addRule(db, { name: "Quotes", conditions: { subject: "quote" }, actions: [draft, attach(mine, theirs, "file_made-up", "{{the best file}}")] });
  expect([await actionsOf(id), await linked(id)]).toEqual([[draft, attach(mine)], [mine]]);
  const copy = (await duplicateRule(db, ACCOUNT, id))!;
  expect(await linked(copy.id)).toEqual([mine]);
  await deleteRule(db, ACCOUNT, id);
  await restoreDeletedRule(db, ACCOUNT, id);
  expect(await linked(id)).toEqual([mine]);
  await deleteAccountData(db, ACCOUNT);
  for (const table of ["rules", "rule_files", "rule_versions", "library_files"]) expect(await db.query(`select 1 from ${table} where mail_account_id = $1`, [ACCOUNT]), table).toEqual([]);
});

it("rules that had files before this was an action get it from the migration", async () => {
  const file = await add("a.pdf");
  const id = await addRule(db, { name: "Quotes", conditions: { subject: "quote" }, actions: [draft] });
  await db.query("alter table rule_files disable trigger rule_files_sync");
  await db.query("insert into rule_files (rule_id, file_id, mail_account_id) values ($1, $2, $3)", [id, file, ACCOUNT]);
  await db.query("alter table rule_files enable trigger rule_files_sync");
  expect(await actionsOf(id)).toEqual([draft]);
  const migration = readFileSync(new URL("../../../packages/db/migrations/212_rule_attach_files.sql", import.meta.url), "utf8");
  await db.tx(async (tx) => { await tx.query(/select set_config\('app\.rule_reason', 'The files[\s\S]*?where exists[^;]*;/.exec(migration)![0]); });
  expect([await actionsOf(id), await linked(id)]).toEqual([[draft, attach(file)], [file]]);
  expect((await listRuleVersions(db, ACCOUNT, id))[0]).toMatchObject({ change: "edited", reason: expect.stringContaining("part of the rule") });
});
