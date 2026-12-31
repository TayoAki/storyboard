import { lookup } from "node:dns/promises";
import { Agent, request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { StringDecoder } from "node:string_decoder";
import { checkOutboundUrl, extraPorts, parsePublicUrl } from "@app/core";
import { isPublicAddress } from "./address";

/**
 * The only code in the app that calls an address a user typed: connected tool
 * servers and webhooks. What it promises:
 *
 * - https only, on 443 or a port the operator listed (OUTBOUND_PORTS), with the
 *   certificate checked against the name.
 * - The name is looked up here, once. Every address it gives must be public,
 *   and the connection goes to one of those very addresses, so a name that
 *   changes its answer afterwards changes nothing.
 * - No redirect is followed, no proxy from the environment is used, no
 *   connection is reused, nothing is decompressed.
 * - One time limit covers everything from the lookup to the last byte. Headers
 *   and body are cut off at fixed sizes.
 *
 * Errors never hold the address or a header, because either may be a secret.
 */
export type OutboundRequest = {
  url: string;
  method: "POST" | "DELETE";
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Given each piece of the body as it comes. Answer true to stop: what was needed has arrived. */
  enough?: (text: string, headers: Record<string, string>) => boolean;
};

export type OutboundResult =
  /** An answer came. `truncated`: the body was longer than allowed and the rest was not read. */
  | { outcome: "answered"; status: number; headers: Record<string, string>; body: string; truncated: boolean; ms: number }
  /** Never left this machine. `permanent`: trying again cannot help while the address stays the same. */
  | { outcome: "not_sent"; error: string; permanent: boolean; ms: number }
  /** It may have arrived. Do not repeat it unless repeating is harmless. */
  | { outcome: "unknown"; error: string; ms: number };

export const OUTBOUND_LIMITS = { timeoutMs: 20_000, maxBytes: 1024 * 1024, maxHeaderBytes: 16 * 1024, maxRequestBytes: 256 * 1024, addresses: 3 } as const;

type Address = { address: string; family: number };
/** What a test may replace, inside its own process. There is no setting that does this. */
export type OutboundTestNetwork = {
  resolve?: (host: string) => Promise<Address[]>;
  /** Addresses that may be used although they are not public: the test's own server. */
  allow?: (address: string) => boolean;
  /** The certificate of the test's own server. */
  ca?: string;
  ports?: number[];
};
let test: OutboundTestNetwork | null = null;
export function setOutboundTestNetwork(next: OutboundTestNetwork | null): void {
  if (process.env.NODE_ENV === "production") throw new Error("The network cannot be replaced in production.");
  test = next;
}

/** The address check with this server's own settings. */
export function checkAddress(input: string, env: Record<string, string | undefined> = process.env) {
  const own = parsePublicUrl(env.APP_URL);
  return checkOutboundUrl(input, { ports: [...extraPorts(env.OUTBOUND_PORTS), ...(test?.ports ?? [])], ownHost: own ? new URL(own.origin).hostname : null });
}

const PRIVATE = "That name points to a private or reserved address, so it was not called.";
class Deadline extends Error {}

export async function outboundRequest(input: OutboundRequest): Promise<OutboundResult> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  const refuse = (error: string, permanent: boolean): OutboundResult => ({ outcome: "not_sent", error, permanent, ms: ms() });
  const checked = checkAddress(input.url);
  if (!checked.ok) return refuse(checked.error, true);
  if (Buffer.byteLength(input.body ?? "") > OUTBOUND_LIMITS.maxRequestBytes) return refuse("That is too much to send.", true);

  const limit = input.timeoutMs ?? OUTBOUND_LIMITS.timeoutMs;
  let stop!: (error: Error) => void;
  const expired = new Promise<never>((_, reject) => (stop = reject));
  expired.catch(() => {});
  const timer = setTimeout(() => stop(new Deadline()), limit);
  try {
    let addresses: Address[];
    try {
      addresses = await Promise.race([(test?.resolve ?? resolve)(checked.host), expired]);
    } catch (error) {
      return refuse(error instanceof Deadline ? "Looking up the name took too long." : "The name could not be found.", false);
    }
    if (addresses.length === 0) return refuse("The name could not be found.", false);
    // All of them, not only the first: a name that mixes public and private addresses is not one to trust.
    if (!addresses.every(({ address }) => isPublicAddress(address) || test?.allow?.(address))) return refuse(PRIVATE, true);

    const order = [...addresses].sort((a, b) => a.family - b.family).slice(0, OUTBOUND_LIMITS.addresses);
    let last: OutboundResult | null = null;
    for (const { address } of order) {
      last = await attempt(input, new URL(checked.url), checked.port, address, expired, ms);
      // Another address is tried only when nothing at all was sent.
      if (last.outcome !== "not_sent" || last.permanent) return last;
    }
    return last!;
  } finally {
    clearTimeout(timer);
  }
}

/** Every address of a name, from this machine's own resolver. */
const resolve = (host: string): Promise<Address[]> => lookup(host, { all: true, verbatim: true });

function attempt(input: OutboundRequest, url: URL, port: number, address: string, expired: Promise<never>, ms: () => number): Promise<OutboundResult> {
  const maxBytes = input.maxBytes ?? OUTBOUND_LIMITS.maxBytes;
  // An agent of its own: the shared one may be set up for a proxy (NODE_USE_ENV_PROXY) and keeps connections.
  const agent = new Agent({ keepAlive: false, maxCachedSessions: 0 });
  return new Promise<OutboundResult>((done) => {
    let secured = false;
    let settled = false;
    let answer: { status: number; headers: Record<string, string> } | null = null;
    const finish = (result: OutboundResult) => {
      if (settled) return;
      settled = true;
      done(result);
      request?.destroy();
      agent.destroy();
    };
    const fail = (error: unknown) => {
      const late = error instanceof Deadline;
      if (answer) return finish({ outcome: "unknown", error: late ? "The answer took too long." : "The connection broke in the middle of the answer.", ms: ms() });
      if (secured) return finish({ outcome: "unknown", error: late ? "There was no answer in time." : "The connection broke before there was an answer.", ms: ms() });
      finish({ outcome: "not_sent", permanent: false, error: late ? "The server could not be reached in time." : reason(error), ms: ms() });
    };

    let request: ReturnType<typeof httpsRequest> | undefined;
    try {
      request = httpsRequest({
        agent, method: input.method,
        // The checked address itself: there is no name left to look up. The certificate must still be for the name.
        host: address, port, servername: url.hostname, path: `${url.pathname}${url.search}`,
        headers: { ...input.headers, host: url.host, "accept-encoding": "identity", "user-agent": "inbox-app", connection: "close", ...(input.body !== undefined ? { "content-length": Buffer.byteLength(input.body) } : {}) },
        rejectUnauthorized: true, minVersion: "TLSv1.2", maxHeaderSize: OUTBOUND_LIMITS.maxHeaderBytes, insecureHTTPParser: false,
        ...(test?.ca ? { ca: test.ca } : {}),
      });
    } catch {
      return finish({ outcome: "not_sent", permanent: true, error: "The request could not be made: a header or the address is not valid.", ms: ms() });
    }
    expired.catch(fail);
    request.on("socket", (socket) => {
      socket.once("connect", () => {
        // Belt and braces: the other end must be the address that was checked.
        if (socket.remoteAddress !== address && socket.remoteAddress !== `::ffff:${address}`) fail(new Error("address"));
      });
      socket.once("secureConnect", () => (secured = true));
    });
    request.on("error", fail);
    request.on("response", (response: IncomingMessage) => {
      answer = { status: response.statusCode ?? 0, headers: headersOf(response) };
      if (!["", "identity"].includes(answer.headers["content-encoding"] ?? "")) return finish({ outcome: "answered", ...answer, body: "", truncated: true, ms: ms() });
      const parts: Buffer[] = [];
      const text = new StringDecoder("utf8");
      let size = 0;
      const end = (truncated: boolean) => finish({ outcome: "answered", ...answer!, body: Buffer.concat(parts).toString("utf8"), truncated, ms: ms() });
      response.on("data", (part: Buffer) => {
        size += part.length;
        if (size > maxBytes) {
          parts.push(part.subarray(0, Math.max(0, part.length - (size - maxBytes))));
          return end(true);
        }
        parts.push(part);
        if (input.enough?.(text.write(part), answer!.headers)) end(false);
      });
      response.on("end", () => (response.complete ? end(false) : fail(new Error("cut off"))));
      response.on("error", fail);
      response.on("aborted", () => fail(new Error("cut off")));
    });
    request.end(input.body);
  });
}

function headersOf(response: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) headers[name] = Array.isArray(value) ? value.join(", ") : (value ?? "");
  return headers;
}

/** In plain words, without the address. */
function reason(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  if (/^(ERR_TLS|CERT_|DEPTH_|SELF_SIGNED|UNABLE_TO|ERR_SSL|EPROTO|HOSTNAME)/.test(code)) return "The server’s certificate could not be trusted, so nothing was sent.";
  if (["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT", "ECONNRESET", "EPIPE"].includes(code)) return "The server could not be reached.";
  return "The connection could not be made.";
}

/** Seconds the server asked to wait (Retry-After), at most `max`. */
export function retryAfter(headers: Record<string, string>, max: number): number | undefined {
  const value = headers["retry-after"];
  const seconds = value && /^\d{1,9}$/.test(value) ? Number(value) : value ? Math.ceil((Date.parse(value) - Date.now()) / 1000) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, max) : undefined;
}
