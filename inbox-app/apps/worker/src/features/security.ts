import { isConnectedMailbox } from "@app/core";
import {
  dueClosures, ensureSecurityTick, failRetention, noteClosureError, pruneSecurityLog, RETENTION_JOB, runClosure, runRetention, SECURITY_TICK, startDueRetention, sweepClosing, syncBlockedDomains, type Disconnect,
} from "@app/db";
import { registerHandler } from "../hooks";

/**
 * The hourly security job: finish accounts whose waiting period is over, keep
 * stopped mailboxes stopped, start the removals people asked for, and drop
 * account events past their limit. None of it touches a mailbox's contents.
 */
const COMPOSIO = "https://backend.composio.dev/api/v3.1";

/**
 * Ends a connection at Composio, which also withdraws the access at Google or Microsoft.
 * The same documented call the Mailboxes screen makes (apps/web/lib/connect/
 * composio.ts); never run against a live project. Already gone is fine.
 */
export const composioDisconnect = (env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch): Disconnect => async ({ provider, externalId }) => {
  if (!isConnectedMailbox(provider) || !externalId || !env.COMPOSIO_API_KEY) return;
  const response = await fetcher(`${COMPOSIO}/connected_accounts/${encodeURIComponent(externalId)}?revoke_on_delete=true`, {
    method: "DELETE", headers: { "x-api-key": env.COMPOSIO_API_KEY }, redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok && response.status !== 404) throw new Error(`Composio answered ${response.status} when asked to end a connection`);
};

let disconnect: Disconnect = composioDisconnect();
/** Tests replace the outside call. Null goes back to the real one. */
export function setDisconnect(next: Disconnect | null): void {
  disconnect = next ?? composioDisconnect();
}

registerHandler(SECURITY_TICK, async ({ db }) => {
  await ensureSecurityTick(db); // the next one first, so a failure below cannot end the chain
  await db.query("delete from jobs where type = $1 and status = 'done' and finished_at < now() - interval '1 day'", [SECURITY_TICK]);
  await db.query("delete from jobs where type = $1 and status = 'done' and finished_at < now() - interval '7 days'", [RETENTION_JOB]);
  const problems: unknown[] = [];
  const step = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      problems.push(error);
    }
  };
  await step(() => sweepClosing(db));
  for (const userId of await dueClosures(db)) {
    await step(async () => {
      try {
        await runClosure(db, userId, disconnect);
      } catch (error) {
        await noteClosureError(db, userId, error);
        throw error;
      }
    });
  }
  // An address trusted on another screen since the last hour is left out of a blocked domain from now on.
  for (const row of await db.query<{ id: string }>(
    `select distinct r.mail_account_id as id from rules r join blocked_domains b on b.mail_account_id = r.mail_account_id join cold_email_allowed c on c.mail_account_id = r.mail_account_id and split_part(c.email, '@', 2) = b.domain
     where r.id = 'rule_blocked_domains_' || r.mail_account_id and r.enabled and position(c.email in coalesce(r.conditions->>'notFrom', '')) = 0`,
  )) await step(() => syncBlockedDomains(db, row.id));
  await step(() => startDueRetention(db));
  await step(() => pruneSecurityLog(db));
  if (problems.length) throw problems[0]; // retried by the queue; every step is safe to repeat
});

registerHandler(RETENTION_JOB, async ({ db }, job) => {
  const { runId } = job.payload as { runId: string };
  try {
    await runRetention(db, runId, () => db.query("update jobs set locked_at = now() where id = $1", [job.id]));
  } catch (error) {
    if (job.attempts >= job.max_attempts) await failRetention(db, runId, error instanceof Error ? error.message : String(error));
    throw error;
  }
});
