import { isNotifyUrl, isPushUrl, NOTIFY_HOSTS, type NotifyService } from "@app/core";

/**
 * The only code in the app that talks to Slack, Telegram or a browser's push
 * service. It can reach https://hooks.slack.com, https://api.telegram.org and
 * the push services listed in packages/core/src/push.ts and nothing else, and
 * it never follows a redirect. Errors never contain the address, because the
 * address is the credential.
 */
export type NotifyFetch = (url: string, init: RequestInit) => Promise<Response>;

export type NotifyResult =
  | { outcome: "ok"; data: any }
  /** The service answered no. Nothing was delivered. `retryAfter`: seconds to wait; `temporary`: worth another try. */
  | { outcome: "refused"; error: string; temporary: boolean; retryAfter?: number; /** Push: the browser has switched it off for good. */ gone?: boolean }
  /** The connection broke after the request may have arrived. It must not be sent again. */
  | { outcome: "unknown"; error: string };

export class NotifyAddressRefused extends Error {
  constructor() {
    super("Refused: notifications may only be sent to Slack, Telegram and browsers.");
    this.name = "NotifyAddressRefused";
  }
}

const TIMEOUT_MS = 15_000;
const MAX_ANSWER = 512 * 1024;
/** Failures that happen before a request can leave this machine. */
const NEVER_SENT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
type Service = NotifyService | "push";
const NAME: Record<Service, string> = { slack: "Slack", telegram: "Telegram", push: "the browser’s push service" };
const JSON_TYPE = { "content-type": "application/json; charset=utf-8" };

let override: NotifyFetch | null = null;
/** Tests replace the network with a stub. Pass null to go back to the real one. */
export function setNotifyFetch(next: NotifyFetch | null): void {
  override = next;
}

async function readAnswer(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_ANSWER) {
      await reader.cancel().catch(() => {});
      break;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

function errorCode(error: unknown): string {
  for (let current = error as any; current; current = current.cause) if (typeof current.code === "string") return current.code;
  return "";
}

async function request(service: Service, url: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = JSON_TYPE): Promise<NotifyResult> {
  if (!(service === "push" ? isPushUrl(url) : isNotifyUrl(service, url))) throw new NotifyAddressRefused();
  let response: Response;
  try {
    response = await (override ?? fetch)(url, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const code = errorCode(error);
    if (NEVER_SENT.has(code)) return { outcome: "refused", temporary: true, error: `Could not reach ${NAME[service]} (${code}).` };
    return { outcome: "unknown", error: `The connection to ${NAME[service]} broke before it answered.` };
  }
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel().catch(() => {});
    return { outcome: "refused", temporary: false, error: `${NAME[service]} answered with a redirect, which is never followed.` };
  }
  // The status line alone decides: an answer that cannot be read does not turn a refusal into a delivery.
  const text = await readAnswer(response).catch(() => "");
  // 503 and 429 say the request was not taken. Any other server error may have come after the message went out.
  if (response.status >= 500 && response.status !== 503) return { outcome: "unknown", error: `${NAME[service]} had a problem (status ${response.status}).` };
  const temporary = response.status === 429 || response.status === 503;
  const wait = Number(response.headers.get("retry-after"));
  const retryAfter = Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3600) : undefined;
  if (service === "push") {
    if (response.ok) return { outcome: "ok", data: null };
    return { outcome: "refused", temporary, retryAfter: response.status === 429 ? (retryAfter ?? 60) : undefined, gone: response.status === 404 || response.status === 410, error: `The browser’s push service refused it (status ${response.status}).` };
  }
  if (service === "slack") {
    if (response.ok) return { outcome: "ok", data: null };
    const reason = /^[a-z_]{2,60}$/.test(text.trim()) ? text.trim() : `status ${response.status}`;
    return { outcome: "refused", temporary, retryAfter: response.status === 429 ? (retryAfter ?? 60) : undefined, error: `Slack refused it (${reason}).` };
  }
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Telegram always answers in JSON; anything else is treated by its status below.
  }
  if (response.ok && data?.ok === true) return { outcome: "ok", data: data.result };
  if (response.ok) return { outcome: "unknown", error: "Telegram's answer could not be read." };
  const said = typeof data?.description === "string" ? data.description.replace(/[^\x20-\x7e]/g, " ").slice(0, 160) : `status ${response.status}`;
  const waitFor = Number(data?.parameters?.retry_after);
  return {
    outcome: "refused", temporary, error: `Telegram refused it (${said}).`,
    retryAfter: response.status === 429 ? Math.min(waitFor > 0 ? waitFor : (retryAfter ?? 60), 3600) : undefined,
  };
}

/** Post to the user's own incoming webhook. */
export const callSlack = (webhookUrl: string, payload: unknown) => request("slack", webhookUrl, JSON.stringify(payload));
/** An encrypted message for one browser; see web-push.ts. */
export const callPush = (endpoint: string, body: Buffer, headers: Record<string, string>) => request("push", endpoint, new Uint8Array(body), headers);

export type TelegramMethod = "getMe" | "setWebhook" | "deleteWebhook" | "getUpdates" | "sendMessage" | "editMessageText" | "sendChatAction" | "setMyCommands" | "getFile";
/** Call one bot method. The token and method are placed in the path, so both are checked first. */
export function callTelegram(token: string, method: TelegramMethod, body: Record<string, unknown> = {}): Promise<NotifyResult> {
  if (!/^\d{5,16}:[A-Za-z0-9_-]{30,64}$/.test(token) || !/^[A-Za-z]+$/.test(method)) throw new NotifyAddressRefused();
  return request("telegram", `https://${NOTIFY_HOSTS.telegram}/bot${token}/${method}`, JSON.stringify(body));
}

/** A file somebody sent to the bot, such as a voice message. Null when it is too large or cannot be had. */
export async function readTelegramFile(token: string, fileId: string, maxBytes: number): Promise<Uint8Array | null> {
  const found = await callTelegram(token, "getFile", { file_id: fileId });
  const path = found.outcome === "ok" ? found.data?.file_path : null;
  if (typeof path !== "string" || !/^[\w-]+(?:[/.][\w-]+)*$/.test(path) || Number(found.outcome === "ok" && found.data?.file_size) > maxBytes) return null;
  const url = `https://${NOTIFY_HOSTS.telegram}/file/bot${token}/${path}`;
  if (!isNotifyUrl("telegram", url)) throw new NotifyAddressRefused();
  try {
    const response = await (override ?? fetch)(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok || Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
  } catch {
    return null;
  }
}
