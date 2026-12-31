import { listMyActivity, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { ACCOUNT, reset, setupDb } from "./harness";

/** The person's own trail across the app: theirs only, and only from mailboxes they are in. */
let db: Db;
const ANN = "act_ann", BEN = "act_ben", ELSEWHERE = "act_box";
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => {
  await reset(db);
  await db.query("delete from mail_accounts where id = $1", [ELSEWHERE]);
  await db.query("delete from users where id like 'act_%'");
  await db.query("insert into users (id, email, name) values ($1, 'ann@act.test', 'Ann'), ($2, 'ben@act.test', 'Ben'), ('act_cat', 'cat@act.test', 'Cat')", [ANN, BEN]);
  await db.query("insert into mail_accounts (id, user_id, email, provider) values ($1, 'act_cat', 'elsewhere@act.test', 'sandbox')", [ELSEWHERE]);
  await db.query("insert into mailbox_members (user_id, mailbox_id, role) values ($1, $3, 'admin'), ($2, $3, 'member')", [ANN, BEN, ACCOUNT]);
  await db.query("insert into audit_events (user_id, kind, detail) values ($1, 'sign_in', '{\"method\":\"dev\"}'), ($2, 'sign_out', '{}')", [ANN, BEN]);
  for (const account of [ACCOUNT, ELSEWHERE]) {
    await db.query("insert into team_events (mail_account_id, actor_id, actor_name, kind, subject_name) values ($1, $2, 'Ann', 'invited', 'x@act.test')", [account, ANN]);
    await db.query("insert into rule_versions (mail_account_id, rule_id, version, change, actor_kind, actor_label, snapshot) values ($1, 'r_act', 1, 'created', 'person', 'Ann', '{\"name\":\"Bills\"}')", [account]);
  }
});
afterAll(async () => {
  await db.query("delete from mail_accounts where id = $1", [ELSEWHERE]);
  await db.query("delete from users where id like 'act_%'");
  await db.close();
});

it("joins the records of one person, without other people's or those of mailboxes they are not in", async () => {
  const ann = await listMyActivity(db, ANN);
  expect(ann.rows.map((row) => `${row.area}:${row.kind}`).sort()).toEqual(["account:sign_in", "rules:created", "team:invited"]);
  expect(ann.total).toBe(3);
  expect(JSON.stringify(ann)).not.toContain("elsewhere@act.test");
  expect((await listMyActivity(db, BEN)).rows.map((row) => row.kind)).toEqual(["sign_out"]);
  expect((await listMyActivity(db, ANN, { area: "team" })).rows).toHaveLength(1);
  const paged = await listMyActivity(db, ANN, { limit: 1, offset: 1 });
  expect([paged.rows.length, paged.total]).toEqual([1, 3]);
});

it("claims no rule change when two people in the mailbox go by the same name", async () => {
  await db.query("update users set name = 'Ann' where id = $1", [BEN]);
  for (const person of [ANN, BEN]) expect((await listMyActivity(db, person, { area: "rules" })).rows).toEqual([]);
});
