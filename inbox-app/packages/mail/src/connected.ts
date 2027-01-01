import { isConnectedMailbox } from "@app/core";
import { ComposioGmailProvider } from "./composio";
import { ComposioOutlookProvider } from "./outlook";
import type { MailProvider } from "./provider";

/** The mailbox of an account that is connected through Composio, whichever service it is at. */
export function connectedMailbox(account: { provider: string; user_id: string; external_id: string | null; email: string }, env: Record<string, string | undefined>): MailProvider {
  if (!isConnectedMailbox(account.provider)) throw new Error(`Unknown mail provider: ${account.provider}`);
  if (!env.COMPOSIO_API_KEY || !account.external_id) throw new Error("Composio is not configured for this account");
  const opts = { apiKey: env.COMPOSIO_API_KEY, userId: account.user_id, connectedAccountId: account.external_id, ownerEmail: account.email };
  return account.provider === "composio_outlook" ? new ComposioOutlookProvider(opts) : new ComposioGmailProvider(opts);
}
