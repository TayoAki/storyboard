/**
 * Connecting a Gmail mailbox through Composio. Every call to Composio made
 * for connecting lives in this file, behind `MailboxConnector`.
 *
 * The person signs in on Composio's hosted page (a "Connect Link"); Composio
 * keeps the Google tokens. This app never sees or stores a mailbox password
 * or token: it stores only the connected account's id.
 *
 * STATUS: written from Composio's public REST reference (v3.1) and NOT run
 * against a live Composio project (no API key was available). Endpoints and
 * request fields are as documented; response fields are read as documented,
 * except the Gmail profile, whose tool output the reference describes only as
 * "data" (the address is looked for under Gmail's own field name).
 *
 *   POST   /connected_accounts/link                      create the hosted sign-in link
 *   GET    /connected_accounts/{id}                      read a connection's status
 *   DELETE /connected_accounts/{id}?revoke_on_delete=true
 *   GET    /auth_configs?toolkit_slug=gmail              find the Gmail auth config
 *   POST   /auth_configs                                 create one on Composio-managed auth
 *   POST   /tools/execute/GMAIL_GET_PROFILE              which address was connected
 *   POST   /trigger_instances/GMAIL_NEW_GMAIL_MESSAGE/upsert
 */

const BASE = "https://backend.composio.dev/api/v3.1";
/** How our own Gmail sign-in settings are called there. */
const CONFIG_NAME = "inbox-app gmail";
export const NEW_MAIL_TRIGGER = "GMAIL_NEW_GMAIL_MESSAGE";

type Env = Record<string, string | undefined>;
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type ConnectLink = { redirectUrl: string; connectedAccountId: string; expiresAt: string | null };
export type Connection = { id: string; status: string; toolkit: string | null; statusReason: string | null };
export type NewMailTrigger = { triggerId: string; type: string | null; fallbackReason: string | null };

export interface MailboxConnector {
  /** A hosted sign-in page for this user. `callbackUrl` is where Composio sends the browser afterwards. */
  createLink(input: { userId: string; callbackUrl: string }): Promise<ConnectLink>;
  getConnection(connectedAccountId: string): Promise<Connection>;
  /** The email address of the connected mailbox, or null when the provider did not say. */
  mailboxAddress(input: { userId: string; connectedAccountId: string }): Promise<string | null>;
  /** Ask to be told about new mail. Safe to repeat: the same trigger is returned. */
  createNewMailTrigger(input: { userId: string; connectedAccountId: string }): Promise<NewMailTrigger>;
  /** Remove the connection and revoke its access at Google. */
  removeConnection(connectedAccountId: string): Promise<void>;
}

export class ConnectorError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ConnectorError";
  }
}

export function composioConnector(options: { apiKey: string; authConfigId?: string; fetch?: Fetch }): MailboxConnector {
  const fetcher = options.fetch ?? fetch;
  let authConfigId = options.authConfigId || null;

  async function api(method: string, path: string, body?: unknown): Promise<any> {
    const response = await fetcher(`${BASE}${path}`, {
      method,
      headers: { "x-api-key": options.apiKey, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: any = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new ConnectorError(`Composio ${method} ${path.split("?")[0]} failed: ${json?.error?.message ?? response.status}`, response.status);
    return json;
  }

  /** The Gmail auth config to connect through: the configured one, else the one made here before, else a new one on Composio-managed auth. Never another product's in the same project. */
  async function gmailAuthConfig(): Promise<string> {
    if (authConfigId) return authConfigId;
    const listed = await api("GET", "/auth_configs?toolkit_slug=gmail&limit=50");
    const usable = (listed.items ?? []).find((item: any) => item?.id && item.name === CONFIG_NAME && item.status !== "DISABLED" && item.toolkit?.slug === "gmail");
    if (usable) return (authConfigId = String(usable.id));
    const made = await api("POST", "/auth_configs", { toolkit: { slug: "gmail" }, auth_config: { type: "use_composio_managed_auth", name: CONFIG_NAME } });
    if (!made.auth_config?.id) throw new ConnectorError("Composio did not return an auth config id", 502);
    return (authConfigId = String(made.auth_config.id));
  }

  return {
    async createLink({ userId, callbackUrl }) {
      const data = await api("POST", "/connected_accounts/link", { auth_config_id: await gmailAuthConfig(), user_id: userId, callback_url: callbackUrl });
      if (!data.redirect_url || !data.connected_account_id) throw new ConnectorError("Composio did not return a sign-in link", 502);
      return { redirectUrl: String(data.redirect_url), connectedAccountId: String(data.connected_account_id), expiresAt: data.expires_at ? String(data.expires_at) : null };
    },

    async getConnection(connectedAccountId) {
      const data = await api("GET", `/connected_accounts/${encodeURIComponent(connectedAccountId)}`);
      return { id: String(data.id ?? connectedAccountId), status: String(data.status ?? "UNKNOWN"), toolkit: data.toolkit?.slug ? String(data.toolkit.slug) : null, statusReason: data.status_reason ? String(data.status_reason) : null };
    },

    async mailboxAddress({ userId, connectedAccountId }) {
      const result = await api("POST", "/tools/execute/GMAIL_GET_PROFILE", { user_id: userId, connected_account_id: connectedAccountId, arguments: { user_id: "me" } });
      if (result.successful === false) throw new ConnectorError(`Composio GMAIL_GET_PROFILE failed: ${result.error ?? "unknown"}`, 502);
      const data = result.data ?? {};
      const address = data.emailAddress ?? data.response_data?.emailAddress ?? data.email_address ?? data.email;
      return typeof address === "string" && address.includes("@") ? address.trim().toLowerCase() : null;
    },

    async createNewMailTrigger({ userId, connectedAccountId }) {
      const data = await api("POST", `/trigger_instances/${NEW_MAIL_TRIGGER}/upsert`, { connected_account_id: connectedAccountId, user_id: userId, trigger_config: {} });
      if (!data.trigger_id) throw new ConnectorError("Composio did not return a trigger id", 502);
      return { triggerId: String(data.trigger_id), type: data.type ? String(data.type) : null, fallbackReason: data.fallback_reason ? String(data.fallback_reason) : null };
    },

    async removeConnection(connectedAccountId) {
      await api("DELETE", `/connected_accounts/${encodeURIComponent(connectedAccountId)}?revoke_on_delete=true`);
    },
  };
}

/** Whether connecting a real mailbox is offered at all. */
export const composioConfigured = (env: Env = process.env) => !!env.COMPOSIO_API_KEY;

export function connectorFromEnv(env: Env = process.env): MailboxConnector | null {
  return env.COMPOSIO_API_KEY ? composioConnector({ apiKey: env.COMPOSIO_API_KEY, authConfigId: env.COMPOSIO_AUTH_CONFIG_ID }) : null;
}
