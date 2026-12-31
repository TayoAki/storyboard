import type { CleanupCondition, CleanupCriteria } from "@app/core";
import { createSandboxStore, runUntilEmpty, type Db } from "@app/db";
import type { MailProvider, SandboxMessage } from "@app/mail";
import { ACCOUNT, engineFor, fakePlanner, handlersFor, OWNER } from "./harness";

/** Shared by the cleanup test files: a sandbox mailbox of old mail, a provider that records its calls, and a queue runner. */

export const DAY = 86_400_000;
export const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
export const LIST_HEADERS = { "List-Id": "News <news.shop.test>", "List-Unsubscribe": "<https://news.shop.test/u>" };

export const criteria = (conditions: CleanupCondition[], overrides: Partial<CleanupCriteria> = {}): CleanupCriteria => ({
  scope: "inbox", mode: "all", conditions, excludeStarred: true, excludeReplied: true, safetyDays: 7, ...overrides,
});
/** Old newsletters: the criteria most tests use. */
export const NEWSLETTERS = criteria([{ kind: "bulk" }, { kind: "older_than", amount: 30, unit: "days" }]);

export async function put(db: Db, id: string, overrides: Partial<SandboxMessage> & { days?: number } = {}, account = ACCOUNT) {
  const { days = 100, ...rest } = overrides;
  const kind = rest.kind ?? "inbound";
  await createSandboxStore(db, account).insert({
    id, threadId: `t_${id}`, kind, fromName: null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER, toEmail: kind === "inbound" ? OWNER : "dana@acme.test",
    subject: `Subject ${id}`, body: `Body ${id}`, labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: daysAgo(days), ...rest,
  });
}
/** An old newsletter in the inbox: matches NEWSLETTERS. */
export const newsletter = (db: Db, id: string, overrides: Partial<SandboxMessage> & { days?: number } = {}, account = ACCOUNT) =>
  put(db, id, { fromEmail: "news@shop.test", fromName: "Shop News", headers: LIST_HEADERS, ...overrides }, account);

/** Many old newsletters at once (ids `${prefix}0`…), each a day older than the one before. */
export async function manyNewsletters(db: Db, prefix: string, count: number, startDays = 100) {
  await db.query(
    `insert into sandbox_messages (id, mail_account_id, thread_id, kind, from_name, from_email, to_email, subject, body, created_at, headers)
     select $2 || n, $1, 't_' || $2 || n, 'inbound', 'Shop News', 'news@shop.test', $3, 'Issue ' || n, 'Body', now() - make_interval(days => $4 + n), $5::jsonb
     from generate_series(0, $6 - 1) as n`,
    [ACCOUNT, prefix, OWNER, startDays, JSON.stringify(LIST_HEADERS), count],
  );
}

/** The whole mailbox, in a form two snapshots can be compared in. */
export const snapshot = (db: Db, account = ACCOUNT) =>
  db.query("select id, thread_id, kind, labels, archived, is_read, starred, subject from sandbox_messages where mail_account_id = $1 order by id", [account]);
export const state = async (db: Db, id: string) => (await createSandboxStore(db, ACCOUNT).get(id))!;

/** Wraps a provider so every method call is written down, and optionally fails some. */
export function recorder(failing?: (method: string, args: any[]) => boolean) {
  const calls: { method: string; args: any[] }[] = [];
  const wrap = (provider: MailProvider): MailProvider =>
    new Proxy(provider, {
      get(target, prop) {
        const value = (target as any)[prop];
        if (typeof value !== "function") return value;
        return (...args: any[]) => {
          calls.push({ method: String(prop), args });
          if (failing?.(String(prop), args)) return Promise.reject(new Error("provider is down"));
          return value.apply(target, args);
        };
      },
    });
  return { calls, wrap, methods: () => [...new Set(calls.map((call) => call.method))].sort() };
}

/**
 * Run the queue until nothing of the cleanup's own is left. A run or an undo
 * that is waiting for a mailbox batch looks again after a delay; here the
 * delay is skipped. Scheduled jobs for future periods are left waiting.
 */
export async function drain(db: Db, wrap?: (provider: MailProvider) => MailProvider, limit?: number): Promise<number> {
  const handlers = handlersFor(engineFor(db, fakePlanner(), wrap));
  let ran = 0;
  for (let round = 0; round < 200; round++) {
    ran += await runUntilEmpty(db, handlers, { backoffSeconds: 0, limit: limit === undefined ? undefined : limit - ran });
    if (limit !== undefined && ran >= limit) break;
    const waiting = await db.query("update jobs set run_at = now() where status = 'queued' and run_at > now() and type in ('cleanup-run', 'cleanup-undo', 'mailbox-ops', 'mailbox-ops-undo') returning id");
    if (waiting.length === 0) break;
  }
  return ran;
}
