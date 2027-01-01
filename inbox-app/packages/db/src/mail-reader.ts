import { connectedMailbox, readOnly, SandboxMailProvider, type MailReader } from "@app/mail";
import type { Queryable } from "./db";
import { createSandboxStore, type MailAccount } from "./repo";

/**
 * A read-only view of an account's mailbox: list conversations, open one,
 * list labels, read a message or a draft. This is what a screen uses to show
 * mail. The object returned has no write method at all, so holding it cannot
 * change a mailbox; every change still goes through a job that the worker
 * runs (`requestMailboxOps`, `requestSaveDraft`, `requestSendDraft`, ...).
 *
 * Reading is scoped to the one account: the sandbox store filters every query
 * by the account id, and a connected mailbox is bound to the account's own
 * connection.
 */
export function mailReaderFor(db: Queryable, account: MailAccount, env: Record<string, string | undefined> = process.env): MailReader {
  if (account.provider === "sandbox") return readOnly(new SandboxMailProvider(createSandboxStore(db, account.id), account.email));
  return readOnly(connectedMailbox(account, env));
}
