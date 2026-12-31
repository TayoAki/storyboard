import { deleteAccountData, logAdmin, requestClosure, runClosure, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT, OWNER, reset, setupDb } from "./harness";
import { findText } from "./security-fill";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); await db.query("insert into users (id, email) values ('user_op', 'op@service.test')"); });
afterAll(() => db.close());

const USER = "user_test";
const OPERATOR = { id: "user_op", email: "op@service.test" };
const rows = () => db.query("select operator_email, action, target_kind, target_id, mailbox_id, reason from admin_log where id > $1 order by id", [since]);
let since = "0";
beforeEach(async () => { since = (await db.query("select coalesce(max(id), 0)::text as id from admin_log"))[0]!.id; });

describe("somebody who is deleted leaves no trace in the operator's records", () => {
  it("their ids, address and whatever was typed about them go; that something was done stays", async () => {
    await logAdmin(db, OPERATOR, { action: "customer_opened", targetKind: "person", targetId: USER, reason: "Asked for help by phone" });
    await logAdmin(db, OPERATOR, { action: "mailbox_paused", targetKind: "mailbox", targetId: ACCOUNT, mailboxId: ACCOUNT, reason: "Too many bounces" });
    await logAdmin(db, OPERATOR, { action: "flag_changed", targetKind: "flag", targetId: "f", reason: `Requested by ${OWNER.toUpperCase()}`, detail: { on: [ACCOUNT] } });
    await logAdmin(db, OPERATOR, { action: "price_changed", targetKind: "price", targetId: "m", reason: "New price list" });
    await requestClosure(db, USER);
    await db.query("update account_closures set delete_after = now() - interval '1 minute'");
    expect(await runClosure(db, USER, async () => {})).toBe("deleted");

    const gone = "[deleted]", by = OPERATOR.email;
    expect(await rows()).toEqual([
      { operator_email: by, action: "customer_opened", target_kind: "person", target_id: gone, mailbox_id: null, reason: gone },
      { operator_email: by, action: "mailbox_paused", target_kind: "mailbox", target_id: gone, mailbox_id: gone, reason: gone },
      { operator_email: by, action: "flag_changed", target_kind: "flag", target_id: "f", mailbox_id: null, reason: gone },
      { operator_email: by, action: "price_changed", target_kind: "price", target_id: "m", mailbox_id: null, reason: "New price list" },
    ]);
    await db.query("delete from jobs");
    expect(await findText(db, [USER, ACCOUNT, OWNER])).toEqual({});
  });

  it("an operator who leaves too", async () => {
    await logAdmin(db, OPERATOR, { action: "customer_opened", targetKind: "person", targetId: USER, reason: "Asked for help" });
    await db.query("insert into admin_incidents (id, title, severity, started_at, created_by) values ('inc_forget', 'Slow', 'minor', now(), $1) on conflict (id) do update set created_by = excluded.created_by", [OPERATOR.email]);
    await db.query("insert into admin_incident_notes (id, incident_id, body, status, by_email) values ('note_forget', 'inc_forget', 'Looking', 'open', $1) on conflict (id) do update set by_email = excluded.by_email", [OPERATOR.email]);
    await db.query("delete from users where id = 'user_op'");
    expect(await rows()).toEqual([{ operator_email: "[deleted]", action: "customer_opened", target_kind: "person", target_id: USER, mailbox_id: null, reason: "[deleted]" }]);
    expect(await findText(db, [OPERATOR.id, OPERATOR.email])).toEqual({});
  });

  it("nobody else can change the log, not even by blanking it or by pretending", async () => {
    await logAdmin(db, OPERATOR, { action: "customer_opened", targetKind: "person", targetId: USER, reason: "Asked for help" });
    const refused = async (setting: string, sql: string) => expect(db.tx(async (tx) => { await tx.query("select set_config('app.forgetting', $1, true)", [setting]); await tx.query(sql); }), sql).rejects.toThrow("can only be added to");
    await refused("", "update admin_log set reason = '[deleted]'");
    await refused(USER, "update admin_log set reason = '[deleted]', target_id = '[deleted]'"); // still here
    await refused("someone_gone", "update admin_log set reason = 'Something nicer'");
    await refused("someone_gone", "update admin_log set action = '[deleted]'");
    await refused("someone_gone", "delete from admin_log");
    // Emptying a mailbox is not deleting it: the record of what was done to it stays.
    await deleteAccountData(db, ACCOUNT);
    expect((await rows())[0]).toMatchObject({ target_id: USER, reason: "Asked for help" });
  });
});
