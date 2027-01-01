import {
  claimConnectAttempt, createConnectAttempt, finishConnectAttempt, newConnectAttemptId, recordAudit, upsertConnectedMailbox, type Db,
} from "@app/db";
import { MAIL_SERVICES, mailService, type MailServiceProvider } from "@app/core";
import type { MailboxConnector } from "./composio";

export const CONNECT_CALLBACK_PATH = "/api/accounts/connect/composio/callback";

/**
 * Step 1: make a hosted sign-in link for this user and remember that we sent
 * them. The attempt id travels in the return address; the connection id stays
 * on the server and is compared when they come back.
 */
export async function beginConnection(db: Db, connector: MailboxConnector, input: { userId: string; appOrigin: string; /** Which mail service. Gmail unless said otherwise. */ provider?: MailServiceProvider }): Promise<{ redirectUrl: string; attemptId: string }> {
  const attemptId = newConnectAttemptId();
  const provider = input.provider ?? "composio";
  const link = await connector.createLink({ toolkit: MAIL_SERVICES[provider].toolkit, userId: input.userId, callbackUrl: `${input.appOrigin}${CONNECT_CALLBACK_PATH}?attempt=${attemptId}` });
  await createConnectAttempt(db, { id: attemptId, userId: input.userId, provider, connectedAccountId: link.connectedAccountId });
  return { redirectUrl: link.redirectUrl, attemptId };
}

export type ConnectionOutcome =
  | { ok: true; mailboxId: string; email: string; created: boolean; trigger: { type: string | null; fallbackReason: string | null } | null; warning: string | null }
  | { ok: false; reason: "attempt" | "mismatch" | "declined" | "inactive" | "address" | "taken" | "full" | "provider" };

/**
 * Step 2: the browser is back. The query string proves nothing by itself
 * (anyone can type one), so: the attempt must be this signed-in user's, still
 * pending and unexpired; the connection id must be the one we created; and
 * Composio itself must say the connection is active and is the mail service
 * that was asked for. Then the
 * mailbox is recorded and the new-mail trigger created. A trigger that cannot
 * be created leaves the mailbox connected but marked, with the reason kept.
 */
export async function completeConnection(
  db: Db,
  connector: MailboxConnector,
  input: { userId: string; attemptId: string | null; status: string | null; connectedAccountId: string | null; /** Where a new mailbox goes. */ companyId?: string; /** Makes sure notices of new mail come here. Returns what is in the way. */ prepare?: () => Promise<string | null> },
): Promise<ConnectionOutcome> {
  const attempt = input.attemptId ? await claimConnectAttempt(db, { id: input.attemptId, userId: input.userId }) : null;
  if (!attempt) return { ok: false, reason: "attempt" };
  const fail = async (reason: Exclude<ConnectionOutcome, { ok: true }>["reason"], error: string): Promise<ConnectionOutcome> => {
    await finishConnectAttempt(db, { id: attempt.id, status: "failed", error });
    return { ok: false, reason };
  };
  if (input.connectedAccountId !== attempt.connectedAccountId) return fail("mismatch", "The return named a different connection than the one started.");
  if (input.status !== "success") return fail("declined", `The provider reported "${String(input.status).slice(0, 40)}".`);

  const service = mailService(attempt.provider);
  if (!service) return fail("inactive", `Unknown mail service ${attempt.provider}.`);

  let email: string | null;
  try {
    const connection = await connector.getConnection(attempt.connectedAccountId);
    if (connection.status !== "ACTIVE" || connection.toolkit !== service.toolkit) {
      return fail("inactive", `Connection is ${connection.status}${connection.statusReason ? `: ${connection.statusReason}` : ""}.`);
    }
    email = await connector.mailboxAddress({ toolkit: service.toolkit, userId: input.userId, connectedAccountId: attempt.connectedAccountId });
  } catch (error) {
    return fail("provider", error instanceof Error ? error.message : "The provider could not be reached.");
  }
  if (!email) return fail("address", "The provider did not say which address was connected.");

  const saved = await upsertConnectedMailbox(db, { userId: input.userId, provider: attempt.provider, email, externalId: attempt.connectedAccountId, companyId: input.companyId });
  if (!saved.ok) {
    // Access was granted but will not be used: give it back rather than leave it open at Composio.
    const left = await connector.removeConnection(attempt.connectedAccountId).then(() => "", (error) => ` The unused connection could not be removed: ${error instanceof Error ? error.message : "unknown error"}`);
    return fail(saved.full ? "full" : "taken", `${saved.error}${left}`);
  }

  let trigger: { triggerId: string; type: string | null; fallbackReason: string | null } | null = null;
  let warning: string | null = null;
  try {
    const inTheWay = await input.prepare?.();
    if (inTheWay) throw new Error(inTheWay);
    trigger = await connector.createNewMailTrigger({ toolkit: service.toolkit, userId: input.userId, connectedAccountId: attempt.connectedAccountId });
  } catch (error) {
    warning = error instanceof Error ? error.message : "The new-mail trigger could not be created.";
    await db.query("update mail_accounts set status = 'needs_trigger' where id = $1", [saved.mailboxId]);
  }
  await finishConnectAttempt(db, { id: attempt.id, status: "connected", mailboxId: saved.mailboxId, triggerId: trigger?.triggerId, triggerType: trigger?.type, error: warning ?? trigger?.fallbackReason });
  await recordAudit(db, { userId: input.userId, kind: "mailbox_connected", detail: { mailboxId: saved.mailboxId, provider: attempt.provider, trigger: trigger?.type ?? null } });
  return { ok: true, mailboxId: saved.mailboxId, email, created: saved.created, trigger: trigger && { type: trigger.type, fallbackReason: trigger.fallbackReason }, warning };
}
