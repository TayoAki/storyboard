import { cleanText, WEBHOOK_KEEP_DAYS, WEBHOOK_PAUSE_AFTER, WEBHOOK_TEST, WEBHOOK_TRIES, WEBHOOK_WAITS } from "@app/core";
import { DELIVER_JOB, outboundRequest, queueDelivery, retryAfter, signingKeys, webhookHeaders, type Db, type OutboundResult, type WebhookRow } from "@app/db";
import { registerHandler } from "../hooks";

/**
 * Sending webhooks. A delivery keeps its id through every try, so a receiver
 * can ignore one it has seen; that is why trying again after an unclear
 * answer is fine here, and is not for tools or email.
 */

/** Short on purpose: a slow receiver must not hold up other people's mail. */
const TIMEOUT_MS = 5000;
const MAX_ANSWER = 4096;

registerHandler(DELIVER_JOB, async (engine, job) => {
  await deliver(engine.db, String(job.payload.accountId), String(job.payload.deliveryId), job.attempts > 1);
});

/** `resumed`: the job ran before and was interrupted, so a delivery still marked "sending" is ours. */
export async function deliver(db: Db, accountId: string, deliveryId: string, resumed = false): Promise<void> {
  const [webhook] = await db.query<WebhookRow & { event: string }>("select w.*, d.event from webhook_deliveries d join webhooks w on w.id = d.webhook_id where d.id = $1 and d.mail_account_id = $2", [deliveryId, accountId]);
  if (!webhook || webhook.sample) return;
  const test = webhook.event === WEBHOOK_TEST;
  if (webhook.status !== "active" && !test) return; // it waits until the webhook is resumed
  const [claimed] = await db.query<{ attempts: number; payload: unknown }>(
    "update webhook_deliveries set status = 'sending', attempts = attempts + 1, next_try_at = null where id = $1 and (status = 'queued' or ($2 and status = 'sending')) returning attempts, payload", [deliveryId, resumed]);
  if (!claimed) return;

  const body = JSON.stringify(claimed.payload);
  let headers: Record<string, string>;
  try {
    headers = webhookHeaders(signingKeys(webhook), deliveryId, body);
  } catch (error) {
    // Without its key nothing can be signed. Trying again cannot help until somebody acts.
    return settle(db, webhook, deliveryId, claimed.attempts, { ok: false, error: error instanceof Error ? error.message : "The signing key could not be read.", final: true, pause: true, status: null, answer: null, ms: 0 }, test);
  }
  const result = await outboundRequest({ url: webhook.url, method: "POST", headers, body, timeoutMs: TIMEOUT_MS, maxBytes: MAX_ANSWER });
  await settle(db, webhook, deliveryId, claimed.attempts, judge(result), test);
  if (Math.random() < 0.05) await db.query("delete from webhook_deliveries where webhook_id = $1 and finished_at < now() - make_interval(days => $2)", [webhook.id, WEBHOOK_KEEP_DAYS]);
}

type Verdict = { ok: boolean; error: string | null; /** Do not try this one again. */ final: boolean; /** Stop the whole webhook now. */ pause: boolean; status: number | null; answer: string | null; ms: number; wait?: number };
function judge(result: OutboundResult): Verdict {
  if (result.outcome !== "answered") return { ok: false, error: result.error, final: result.outcome === "not_sent" && result.permanent, pause: false, status: null, answer: null, ms: result.ms };
  const { status, ms } = result;
  const base = { status, answer: cleanText(result.body, 500) || null, ms };
  if (status >= 200 && status < 300) return { ...base, ok: true, error: null, final: true, pause: false };
  if (status >= 300 && status < 400) return { ...base, ok: false, error: "It answered with a redirect, which is never followed.", final: false, pause: false };
  if (status === 410) return { ...base, ok: false, error: "It answered that it is gone for good.", final: true, pause: true };
  return { ...base, ok: false, error: `It answered with status ${status}.`, final: false, pause: false, wait: status === 429 || status === 503 ? retryAfter(result.headers, 28_800) : undefined };
}

async function settle(db: Db, webhook: WebhookRow, deliveryId: string, number: number, verdict: Verdict, test: boolean): Promise<void> {
  await db.tx(async (tx) => {
    await tx.query("insert into webhook_attempts (delivery_id, mail_account_id, number, http_status, error, answer, duration_ms) values ($1,$2,$3,$4,$5,$6,$7)", [deliveryId, webhook.mail_account_id, number, verdict.status, verdict.error, verdict.answer, verdict.ms]);
    if (verdict.ok) {
      await tx.query("update webhook_deliveries set status = 'delivered', finished_at = now() where id = $1", [deliveryId]);
      await tx.query("update webhooks set failures = 0, last_ok_at = now() where id = $1", [webhook.id]);
      return;
    }
    // Tries are counted in rounds, so one sent again by hand gets the full round.
    const round = (number - 1) % WEBHOOK_TRIES;
    const wait = WEBHOOK_WAITS[round];
    if (verdict.final || test || wait === undefined) await tx.query("update webhook_deliveries set status = 'failed', finished_at = now() where id = $1", [deliveryId]);
    else {
      const at = new Date(Date.now() + Math.max(wait, verdict.wait ?? 0) * 1000);
      await tx.query("update webhook_deliveries set status = 'queued', next_try_at = $2 where id = $1", [deliveryId, at]);
      await queueDelivery(tx, webhook.mail_account_id, deliveryId, at);
    }
    if (test) return;
    await tx.query(
      `update webhooks set failures = failures + 1,
         paused_by = case when status = 'active' and ($2 or failures + 1 >= $3) then 'failures' else paused_by end,
         paused_reason = case when status = 'active' and ($2 or failures + 1 >= $3) then $4 else paused_reason end,
         status = case when $2 or failures + 1 >= $3 then 'paused' else status end, updated_at = now()
       where id = $1`,
      [webhook.id, verdict.pause, WEBHOOK_PAUSE_AFTER, `${verdict.pause ? "It was stopped at once." : `${WEBHOOK_PAUSE_AFTER} tries in a row failed.`} The last problem: ${verdict.error}`],
    );
  });
}
