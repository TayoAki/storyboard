import { actInSandboxMailbox, getMailboxWatch, listLearningItems, listSeenChanges, runUntilEmpty, saveWatchSettings, WATCH_JOB, type Db } from "@app/db";
import type { PlannerDeps } from "@app/core";
import type { MailProvider } from "@app/mail";
import { watchMailbox } from "../src/features/learning";
import { ACCOUNT, engineFor, fakePlanner, handlersFor } from "./harness";

/** Shared by the learning tests: the user acting in their own mail program, and the app looking at what changed. */
export const BOX = { id: ACCOUNT, provider: "sandbox" };
export const drain = (db: Db, planner: PlannerDeps = fakePlanner(), wrap?: (provider: MailProvider) => MailProvider) => runUntilEmpty(db, handlersFor(engineFor(db, planner, wrap)), { backoffSeconds: 0 });
export const look = (db: Db) => watchMailbox(engineFor(db, fakePlanner()), { payload: { accountId: ACCOUNT } });

export async function startWatching(db: Db, autoLearn = false) {
  await saveWatchSettings(db, BOX, { enabled: true, autoLearn });
  await look(db);
  if ((await getMailboxWatch(db, ACCOUNT)).position === null) throw new Error("watching did not start");
  // The regular look comes due every 20 seconds of the clock. One that comes due in the middle of a
  // test would take the changes before the test's own look does, so here it waits.
  await db.query("update jobs set run_at = now() + interval '1 day' where type = $1 and status = 'queued'", [WATCH_JOB]);
}
export const byHand = (db: Db, messageId: string, op: Parameters<typeof actInSandboxMailbox>[2]["op"], label?: string, wholeThread = false) => actInSandboxMailbox(db, ACCOUNT, { messageId, op, label, wholeThread });
export const seen = (db: Db) => listSeenChanges(db, ACCOUNT);
export const items = (db: Db) => listLearningItems(db, ACCOUNT);
export const watch = (db: Db) => getMailboxWatch(db, ACCOUNT);
