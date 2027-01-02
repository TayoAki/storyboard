import { actionWords, appIsBlocked, cleanText, signInFor, type SignIn } from "@app/core";
import { uploadFile } from "@app/mail";
import { sha256 } from "../tools/digest";
import type { CallOutcome, Discovery, ListedTool } from "../tools/protocol";

/**
 * Composio, for apps. Everything that is asked of it for apps is asked here.
 *
 * Two rules, because the project behind the key may hold other products'
 * connections. Every connection of ours is a person of its own there, named
 * after its id (`appUser`), and no account is read, used or removed unless it
 * bears that name. And only sign-in settings that bear our name are used.
 */
export const COMPOSIO_API = "https://backend.composio.dev/api/v3.1";
const CONFIG_NAME = "inbox-app";
/** What an app connection "speaks", where a tool server has a protocol version. */
export const APP_PROTOCOL = "composio";
const MAX_ACTIONS = 3000;
const MAX_SCHEMA = 120_000;
const MAX_ANSWER = 20_000;
const HINTS = ["readOnlyHint", "createHint", "updateHint", "deleteHint", "destructiveHint", "idempotentHint", "openWorldHint"];

export const appUser = (connectionId: string) => `${CONFIG_NAME}:${connectionId}`;
/** Stands where a tool server has its address. Names the account too, so that signing in to another one is another address. */
export const appAddress = (slug: string, appAccountId: string | null) => `composio://${slug}/${appAccountId ?? "open"}`;

export type CatalogueApp = SignIn & { slug: string; name: string; description: string; logo: string | null; categories: string[]; actions: number };
export type SetupField = { name: string; label: string; about: string; secret: boolean; required: boolean; preset: string };
export type AppAccount = { id: string; user: string | null; app: string | null; status: string; reason: string | null };
export type AppTarget = { connectionId: string; app: string; appAccountId: string | null };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class AppsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "AppsError";
  }
}

export class AppCallError extends AppsError {
  constructor(message: string, status: number, readonly unclear: boolean) {
    super(message, status);
    this.name = "AppCallError";
  }
}

const text = (value: unknown, max: number) => (typeof value === "string" ? cleanText(value, max).replace(/\s+/g, " ").trim() : "");
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

export type AppsClient = ReturnType<typeof composioApps>;
export function composioApps(options: { apiKey: string; fetch?: Fetch }) {
  const send: Fetch = options.fetch ?? ((url, init) => fetch(url, init));

  async function raw(method: string, path: string, body?: string, timeoutMs = 20_000): Promise<{ status: number; json: any }> {
    const response = await send(`${COMPOSIO_API}${path}`, { method, body, redirect: "error", signal: AbortSignal.timeout(timeoutMs), headers: { "x-api-key": options.apiKey, ...(body === undefined ? {} : { "content-type": "application/json" }) } });
    return { status: response.status, json: await response.json().catch(() => null) };
  }
  async function ask(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<any> {
    const answer = await raw(method, path, body === undefined ? undefined : JSON.stringify(body), timeoutMs).catch(() => { throw new AppsError("Composio could not be reached. Try again in a moment.", 0); });
    if (answer.status >= 200 && answer.status < 300) return answer.json ?? {};
    throw new AppsError(answer.status === 401 ? "Composio did not accept this server’s key." : answer.status === 429 ? "Composio is busy. Try again in a minute." : text(answer.json?.error?.message, 300) || `Composio answered with an error (${answer.status}).`, answer.status);
  }
  async function pages(path: string, most: number): Promise<any[]> {
    const items: any[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await ask("GET", `${path}${path.includes("?") ? "&" : "?"}limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, undefined, 45_000);
      items.push(...list(page.items));
      const next: unknown = page.next_cursor;
      cursor = typeof next === "string" && next && next !== cursor && list(page.items).length ? next : null;
    } while (cursor && items.length < most);
    return items;
  }
  const makeConfig = async (slug: string, config: object) => {
    const made = await ask("POST", "/auth_configs", { toolkit: { slug }, auth_config: config });
    if (!made.auth_config?.id) throw new AppsError("Composio did not return the sign-in settings.", 502);
    return String(made.auth_config.id);
  };
  const account = async (id: string): Promise<AppAccount | null> => {
    try {
      const data = await ask("GET", `/connected_accounts/${encodeURIComponent(id)}`);
      return { id: String(data.id ?? id), user: data.user_id ? String(data.user_id) : null, app: data.toolkit?.slug ? String(data.toolkit.slug) : null, status: String(data.status ?? "UNKNOWN"), reason: text(data.status_reason, 200) || null };
    } catch (error) {
      if (error instanceof AppsError && error.status === 404) return null;
      throw error;
    }
  };
  const execute = (target: AppTarget, call: { name: string; argumentsText: string; version: string | null }, timeoutMs: number) => {
    const about = { user_id: appUser(target.connectionId), ...(target.appAccountId ? { connected_account_id: target.appAccountId } : {}), ...(call.version ? { version: call.version } : {}) };
    return raw("POST", `/tools/execute/${encodeURIComponent(call.name)}`, `${JSON.stringify(about).slice(0, -1)},"arguments":${call.argumentsText}}`, timeoutMs).catch(() => ({ status: 0, json: null }));
  };

  return {
    /** Every app there is, the most used first. */
    async catalogue(): Promise<CatalogueApp[]> {
      const seen = new Map<string, CatalogueApp>();
      for (const item of await pages("/toolkits", 20_000)) {
        const slug = String(item?.slug ?? "");
        if (appIsBlocked(slug) || seen.has(slug) || item.is_local_toolkit === true || !(item.meta?.tools_count > 0)) continue;
        const logo = typeof item.meta?.logo === "string" && /^https:\/\/logos\.composio\.dev\/[\w./-]+$/.test(item.meta.logo) ? item.meta.logo : null;
        seen.set(slug, {
          slug, name: text(item.name, 80) || slug, description: text(item.meta?.description, 400), logo, actions: Number(item.meta.tools_count),
          categories: list(item.meta?.categories).map((entry) => text(entry?.name, 40).toLowerCase()).filter(Boolean),
          ...signInFor({ noAuth: item.no_auth === true, schemes: list(item.auth_schemes).map(String), managed: list(item.composio_managed_auth_schemes).map(String) }),
        });
      }
      return [...seen.values()];
    },

    /** Our own sign-in settings for an app: found again by their name, or made. */
    async signInSettings(slug: string, signIn: Pick<SignIn, "scheme" | "managed">): Promise<string> {
      const name = `${CONFIG_NAME} ${slug}`;
      const found = list((await ask("GET", `/auth_configs?toolkit_slug=${encodeURIComponent(slug)}&limit=100`)).items).find((item) => item?.name === name && item.status === "ENABLED" && item.toolkit?.slug === slug);
      if (found?.id) return String(found.id);
      return makeConfig(slug, signIn.managed ? { type: "use_composio_managed_auth", name } : { type: "use_custom_auth", name, authScheme: signIn.scheme, credentials: {} });
    },

    /** What a service wants to know of an operator who has registered with it, and the address to register there. */
    async setupFields(slug: string): Promise<{ scheme: string; fields: SetupField[] } | null> {
      const detail = await ask("GET", `/toolkits/${encodeURIComponent(slug)}`);
      const way = list(detail.auth_config_details).find((entry) => /OAUTH/.test(String(entry?.mode)) && entry.mode !== "DCR_OAUTH");
      if (!way) return null;
      const read = (field: any, required: boolean): SetupField => ({ name: String(field.name), label: text(field.displayName, 80) || String(field.name), about: text(field.description, 300), secret: field.is_secret === true || /secret|password|private/i.test(String(field.name)), required, preset: typeof field.default === "string" ? field.default : "" });
      const { required, optional } = way.fields?.auth_config_creation ?? {};
      return { scheme: String(way.mode), fields: [...list(required).map((field) => read(field, true)), ...list(optional).map((field) => read(field, false))] };
    },
    /** Sign-in settings on the operator's own registered app. The credentials go to Composio and are not kept here. */
    ownSettings: (slug: string, scheme: string, credentials: Record<string, string>) => makeConfig(slug, { type: "use_custom_auth", name: `${CONFIG_NAME} ${slug} own`, authScheme: scheme, credentials }),

    /** Composio's page where the person signs in, or pastes a key. Neither passes through this app. */
    async link(input: { configId: string; connectionId: string; returnTo: string }): Promise<{ url: string; appAccountId: string }> {
      const made = await ask("POST", "/connected_accounts/link", { auth_config_id: input.configId, user_id: appUser(input.connectionId), callback_url: input.returnTo });
      if (!/^https:\/\//.test(String(made.redirect_url)) || !made.connected_account_id) throw new AppsError("Composio did not return a sign-in page.", 502);
      return { url: String(made.redirect_url), appAccountId: String(made.connected_account_id) };
    },
    account,
    /** Give the access back. Refuses an account that is not this connection's; one that is gone already is fine. */
    async disconnect(connectionId: string, appAccountId: string): Promise<void> {
      const held = await account(appAccountId);
      if (!held) return;
      if (held.user !== appUser(connectionId)) throw new AppsError("That account does not belong to this connection, so it was left alone.", 403);
      await ask("DELETE", `/connected_accounts/${encodeURIComponent(appAccountId)}?revoke_on_delete=true`);
    },

    /** Whether the account still works, and everything the app can do. */
    async discover(target: AppTarget): Promise<Discovery> {
      try {
        if (target.appAccountId) {
          const held = await account(target.appAccountId);
          if (!held || held.user !== appUser(target.connectionId) || held.app !== target.app) return { ok: false, error: "This sign-in no longer exists. Sign in again." };
          if (held.status !== "ACTIVE") return { ok: false, error: `The service no longer accepts this sign-in${held.reason ? ` (${held.reason})` : ""}. Sign in again.` };
        }
        const tools = new Map<string, ListedTool>();
        const leftOut: string[] = [];
        for (const item of await pages(`/tools?toolkit_slug=${encodeURIComponent(target.app)}`, MAX_ACTIONS)) {
          const name = String(item?.slug ?? "");
          if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name) || item.is_deprecated === true || String(item.toolkit?.slug ?? "").toLowerCase() !== target.app.toLowerCase()) continue;
          const schema = item.input_parameters ?? { type: "object", properties: {} };
          if (JSON.stringify(schema).length > MAX_SCHEMA) { leftOut.push(name); continue; }
          const marks = Object.fromEntries([...HINTS, "important"].filter((mark) => list(item.tags).includes(mark)).map((mark) => [mark, true]));
          const title = text(item.name, 120) || actionWords(target.app, name);
          const description = cleanText(typeof item.description === "string" ? item.description : "", 4000);
          tools.set(name, { name, title, description, inputSchema: schema, annotations: marks, version: item.version ? String(item.version).slice(0, 40) : null, fingerprint: sha256(JSON.stringify([name, title, description, schema, { ...marks, important: undefined }])) });
        }
        if (!tools.size) return { ok: false, error: "Composio lists nothing this app can do." };
        return { ok: true, protocol: APP_PROTOCOL, serverName: null, serverVersion: null, tools: [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : 1)), leftOut: leftOut.slice(0, 50) };
      } catch (error) {
        return { ok: false, error: error instanceof AppsError ? error.message : "The app could not be checked." };
      }
    },

    /** Run one action, once. The values go out as the very text that was approved. Never tried again: it may have worked without answering. */
    async run(target: AppTarget, call: { name: string; argumentsText: string; version: string | null }, timeoutMs = 60_000): Promise<CallOutcome> {
      const started = Date.now();
      const values: unknown = JSON.parse(call.argumentsText);
      if (typeof values !== "object" || values === null || Array.isArray(values)) return { outcome: "failed", text: null, error: "The values could not be sent as they were shown.", httpStatus: null, ms: 0 };
      const say = (outcome: CallOutcome["outcome"], answer: string | null, error: string | null, httpStatus: number | null): CallOutcome => ({ outcome, text: answer, error, httpStatus, ms: Date.now() - started });
      const { status, json } = await execute(target, call, timeoutMs);
      if (status === 0 || status >= 500 || (status < 300 && !json)) return say("unknown", null, "No clear answer came back. It may or may not have been done: look in the app before you try again.", status || null);
      if (status >= 300) return say("failed", null, text(json?.error?.message, 400) || `Composio refused it (${status}).`, status);
      const answer = cleanText(json.data === undefined || json.data === null ? "" : typeof json.data === "string" ? json.data : JSON.stringify(json.data, null, 1), MAX_ANSWER);
      if (json.successful === false) return say("tool_error", answer, text(json.error, 600) || "The app reported a problem.", status);
      return say("done", answer, null, status);
    },

    /**
     * An action the app itself needs for something the person switched on
     * (saving files, the assistant in Teams). Answers with the data, or throws:
     * `unclear` says that it may have been done all the same.
     */
    async call(target: AppTarget, name: string, values: object, timeoutMs = 60_000): Promise<any> {
      const { status, json } = await execute(target, { name, argumentsText: JSON.stringify(values), version: null }, timeoutMs);
      if (status === 0 || status >= 500 || (status < 300 && !json)) throw new AppCallError("No clear answer came back.", status, true);
      if (status >= 300) throw new AppCallError(text(json?.error?.message, 400) || `Composio refused it (${status}).`, status, false);
      if (json.successful === false) throw new AppCallError(text(json.error, 400) || "The app reported a problem.", status, false);
      return json.data?.response_data ?? json.data ?? {};
    },
    /** Hand a file to Composio, for an action that takes one. */
    upload: (app: string, action: string, file: { name: string; type: string; content: Buffer }) => uploadFile(COMPOSIO_API, options.apiKey, action, file, app, send),
  };
}

/** Null when this server has no key for Composio. */
export const appsFromEnv = (env: Record<string, string | undefined> = process.env): AppsClient | null => (env.COMPOSIO_API_KEY?.trim() ? composioApps({ apiKey: env.COMPOSIO_API_KEY.trim() }) : null);
