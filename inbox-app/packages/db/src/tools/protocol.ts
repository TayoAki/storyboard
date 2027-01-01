import { argumentHeaders, headerValue, mirroredHeaders, cleanText, TOOL_NAME } from "@app/core";
import { outboundRequest, type OutboundResult } from "../outbound";
import { sha256 } from "./digest";

/**
 * The part of the Model Context Protocol the app needs as a client, written
 * from the public specification: finding out what a server speaks, listing
 * its tools, and calling one. Current version 2026-07-28 (every request stands
 * alone); servers of the versions before it are spoken to with their
 * "initialize" handshake. No sampling, no prompts, no resources, and a server
 * that asks for more input is not answered.
 *
 * Everything a server sends is untrusted. It is cut, cleaned and stored as
 * text, and never decides what is called next.
 */
export const MODERN_PROTOCOL = "2026-07-28";
export const OLDER_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const CLIENT = { name: "inbox-app", version: "1.0.0" };
const LIST_PAGES = 10;
export const MAX_TOOLS = 200;
const MAX_SCHEMA = 20_000;
export const MAX_RESULT = 20_000;

export type Target = { url: string; secret: string | null };
export type ListedTool = { name: string; title: string | null; description: string; inputSchema: unknown; annotations: unknown; fingerprint: string; /** Apps only. */ version?: string | null };
export type Discovery =
  | { ok: true; protocol: string; serverName: string | null; serverVersion: string | null; tools: ListedTool[]; leftOut: string[] }
  | { ok: false; error: string };
export type CallOutcome = {
  /** done | tool_error (it ran and reported a problem) | failed (it did not run) | unknown (it may have run) */
  outcome: "done" | "tool_error" | "failed" | "unknown";
  text: string | null; error: string | null; httpStatus: number | null; ms: number;
};

type Reply =
  | { kind: "result"; result: Record<string, unknown>; status: number; headers: Record<string, string>; ms: number }
  | { kind: "error"; code: number; message: string; data: unknown; status: number; ms: number }
  /** `ran`: false when the server certainly did nothing with it. */
  | { kind: "none"; ran: boolean; error: string; status: number | null; ms: number };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** The server's words in a sentence of ours, on one line. */
const quoted = (text: unknown) => `“${cleanText(text, 300).replace(/\s+/g, " ").trim()}”`;

/** Reads the one answer out of an event stream, piece by piece. Everything else on the stream is ignored. */
class StreamReader {
  found: Record<string, unknown> | null = null;
  private rest = "";
  private data: string[] = [];
  constructor(private id: number) {}
  feed(text: string): boolean {
    if (this.found) return true;
    const lines = (this.rest + text).split(/\r\n|\n|\r(?!$)/);
    this.rest = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") this.flush();
      else if (line.startsWith("data:")) this.data.push(line.slice(5).replace(/^ /, ""));
      if (this.found) return true;
    }
    return false;
  }
  finish(): Record<string, unknown> | null {
    this.feed("\n\n");
    return this.found;
  }
  private flush() {
    const text = this.data.join("\n");
    this.data = [];
    this.found = text ? answerTo(this.id, text) : null;
  }
}

function answerTo(id: number, text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    // A refusal that came before the request was understood may carry no id.
    return isObject(value) && value.jsonrpc === "2.0" && ((value.id === id && ("result" in value || "error" in value)) || (value.id == null && "error" in value)) ? value : null;
  } catch {
    return null;
  }
}

type Rpc = { protocol: string; method: string; params?: Record<string, unknown>; headers?: Record<string, string>; session?: string | null; timeoutMs?: number };

async function send(target: Target, id: number | null, rpc: Rpc): Promise<Reply> {
  const modern = rpc.protocol === MODERN_PROTOCOL;
  const params = modern
    ? { ...rpc.params, _meta: { "io.modelcontextprotocol/protocolVersion": rpc.protocol, "io.modelcontextprotocol/clientInfo": CLIENT, "io.modelcontextprotocol/clientCapabilities": {} } }
    : rpc.params;
  const stream = new StreamReader(id ?? -1);
  const isStream = (headers: Record<string, string>) => /^text\/event-stream\b/i.test(headers["content-type"] ?? "");
  const result: OutboundResult = await outboundRequest({
    url: target.url, method: "POST", timeoutMs: rpc.timeoutMs,
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(rpc.method === "initialize" ? {} : { "mcp-protocol-version": rpc.protocol }),
      ...(modern ? { "mcp-method": rpc.method } : {}),
      ...(rpc.session ? { "mcp-session-id": rpc.session } : {}),
      ...(target.secret ? { authorization: `Bearer ${target.secret}` } : {}),
      ...rpc.headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method: rpc.method, ...(params ? { params } : {}) }),
    enough: (text, headers) => isStream(headers) && stream.feed(text),
  });
  const { ms } = result;
  if (result.outcome === "not_sent") return { kind: "none", ran: false, error: result.error, status: null, ms };
  if (result.outcome === "unknown") return { kind: "none", ran: true, error: result.error, status: null, ms };
  const { status, headers } = result;
  const none = (error: string, ran: boolean): Reply => ({ kind: "none", ran, error, status, ms });
  if (status >= 300 && status < 400) return none("The server answered with a redirect, which is never followed. Use the address it really lives at.", false);
  if (status === 401 || status === 403) return none(target.secret ? "The server refused the key." : "The server wants a key.", false);
  if (id === null) return { kind: "result", result: {}, status, headers, ms };
  const answer = isStream(headers) ? stream.finish() : answerTo(id, result.body);
  if (isObject(answer?.error)) {
    const { code, message, data } = answer.error;
    return { kind: "error", code: typeof code === "number" ? code : 0, message: cleanText(message, 300), data, status, ms };
  }
  if (status >= 400) return none(`The server answered with status ${status}.`, status >= 500);
  if (isObject(answer?.result)) return { kind: "result", result: answer.result, status, headers, ms };
  return none(result.truncated ? "The server’s answer was too long to read." : "The server’s answer could not be read. It may not be a tool server.", true);
}

let counter = 0;
const nextId = () => (counter = (counter + 1) % 1_000_000_000) + 1;
const ask = (target: Target, rpc: Rpc) => send(target, nextId(), rpc);

type Opened = { ok: true; protocol: string; session: string | null; info: unknown } | { ok: false; reply: Reply; error?: string };

/** The handshake of the versions before 2026-07-28. */
async function initialize(target: Target): Promise<Opened> {
  const reply = await ask(target, { protocol: OLDER_PROTOCOLS[0], method: "initialize", params: { protocolVersion: OLDER_PROTOCOLS[0], capabilities: {}, clientInfo: CLIENT } });
  if (reply.kind !== "result") return { ok: false, reply };
  const version = reply.result.protocolVersion;
  if (!(OLDER_PROTOCOLS as readonly unknown[]).includes(version)) return { ok: false, reply, error: "The server speaks a version of the protocol this app does not know." };
  const session = reply.headers["mcp-session-id"];
  if (session !== undefined && !/^[\x21-\x7e]{1,512}$/.test(session)) return { ok: false, reply, error: "The server’s session could not be used." };
  const opened = { ok: true as const, protocol: version as string, session: session ?? null, info: reply.result.serverInfo };
  const noted = await send(target, null, { protocol: opened.protocol, method: "notifications/initialized", session: opened.session });
  return noted.kind === "result" && noted.status < 400 ? opened : { ok: false, reply: noted, error: noted.kind === "result" ? `The server answered with status ${noted.status}.` : undefined };
}

/** Tell an older server that its session is over. Whether it listens does not matter. */
async function close(target: Target, protocol: string, session: string | null): Promise<void> {
  if (!session) return;
  await outboundRequest({ url: target.url, method: "DELETE", headers: { "mcp-session-id": session, "mcp-protocol-version": protocol, ...(target.secret ? { authorization: `Bearer ${target.secret}` } : {}) }, timeoutMs: 2000, maxBytes: 1000 });
}

const wordsFor = (reply: Reply): string => (reply.kind === "none" ? reply.error : reply.kind === "error" ? `The server answered with an error: ${quoted(reply.message || `code ${reply.code}`)}` : "The server’s answer could not be used.");

/** What the server is and which tools it has. Safe to repeat: nothing is changed on the other side. */
export async function discover(target: Target): Promise<Discovery> {
  const first = await ask(target, { protocol: MODERN_PROTOCOL, method: "server/discover" });
  let opened: { protocol: string; session: string | null; info: unknown };
  if (first.kind === "result" && Array.isArray(first.result.supportedVersions) && first.result.supportedVersions.includes(MODERN_PROTOCOL)) {
    const meta = first.result._meta;
    opened = { protocol: MODERN_PROTOCOL, session: null, info: isObject(meta) ? meta["io.modelcontextprotocol/serverInfo"] : null };
  } else {
    // Not reached, not allowed, or a redirect: another greeting would not help.
    if (first.kind === "none" && (first.status === null || first.status < 400 || first.status === 401 || first.status === 403)) return { ok: false, error: first.error };
    const older = await initialize(target);
    if (!older.ok) return { ok: false, error: older.error ?? wordsFor(older.reply) };
    opened = older;
  }
  try {
    return await listTools(target, opened);
  } finally {
    await close(target, opened.protocol, opened.session);
  }
}

async function listTools(target: Target, { protocol, session, info }: { protocol: string; session: string | null; info: unknown }): Promise<Discovery> {
  const tools = new Map<string, ListedTool>();
  const leftOut = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < LIST_PAGES; page++) {
    const reply = await ask(target, { protocol, session, method: "tools/list", params: cursor === undefined ? {} : { cursor } });
    if (reply.kind !== "result") return { ok: false, error: wordsFor(reply) };
    if (!Array.isArray(reply.result.tools)) return { ok: false, error: "The server did not list any tools." };
    for (const entry of reply.result.tools) {
      const tool = readTool(entry);
      if (tool && !tools.has(tool.name) && tools.size < MAX_TOOLS) tools.set(tool.name, tool);
      else leftOut.add(cleanText(isObject(entry) ? entry.name : "", 60) || "A tool without a usable name");
    }
    const next = reply.result.nextCursor;
    if (typeof next !== "string" || next.length > 2000 || next === cursor) break;
    cursor = next;
  }
  const text = (key: string, max: number) => (isObject(info) && typeof info[key] === "string" ? cleanText(info[key], max).trim() || null : null);
  return { ok: true, protocol, serverName: text("name", 80), serverVersion: text("version", 40), tools: [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : 1)), leftOut: [...leftOut].slice(0, 50) };
}

/** Keys in a fixed order, so the same description always has the same fingerprint. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  return isObject(value) ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, child]) => [key, ordered(child)]) : value;
}

/** One listed tool, or null when it cannot be used: a name outside the protocol's letters, no schema, one that is too large, or header marks that break the rules. */
function readTool(entry: unknown): ListedTool | null {
  if (!isObject(entry) || typeof entry.name !== "string" || !TOOL_NAME.test(entry.name) || !isObject(entry.inputSchema)) return null;
  if (JSON.stringify(entry).length > MAX_SCHEMA || mirroredHeaders(entry.inputSchema) === null) return null;
  return {
    name: entry.name, title: cleanText(entry.title, 120).trim() || null, description: cleanText(entry.description, 4000), inputSchema: entry.inputSchema, annotations: isObject(entry.annotations) ? entry.annotations : null,
    fingerprint: sha256(JSON.stringify([entry.name, entry.title ?? null, entry.description ?? null, ordered(entry.inputSchema), ordered(entry.annotations ?? null), ordered(entry.outputSchema ?? null)])),
  };
}

/**
 * Call one tool, once. The arguments go out as the JSON they were approved
 * as. Nothing here is ever tried again: a tool may do its work and still fail
 * to answer.
 */
export async function callTool(target: Target, protocol: string, call: { name: string; argumentsText: string; schema: unknown; timeoutMs?: number }): Promise<CallOutcome> {
  const failed = (error: string, httpStatus: number | null = null, ms = 0): CallOutcome => ({ outcome: "failed", text: null, error, httpStatus, ms });
  const args: unknown = JSON.parse(call.argumentsText);
  if (!isObject(args) || JSON.stringify(args) !== call.argumentsText) return failed("The arguments could not be sent exactly as they were shown.");

  let session: string | null = null;
  let speaks = protocol;
  if (protocol !== MODERN_PROTOCOL) {
    const opened = await initialize(target);
    if (!opened.ok) return failed(opened.error ?? wordsFor(opened.reply), opened.reply.status, opened.reply.ms);
    ({ session, protocol: speaks } = opened);
  }
  const reply = await ask(target, {
    protocol: speaks, session, method: "tools/call", params: { name: call.name, arguments: args }, timeoutMs: call.timeoutMs,
    headers: speaks === MODERN_PROTOCOL ? { "mcp-name": headerValue(call.name), ...argumentHeaders(call.schema, args) } : {},
  });
  await close(target, speaks, session);
  if (reply.kind === "error") return failed(wordsFor(reply), reply.status, reply.ms);
  if (reply.kind === "none") return { outcome: reply.ran ? "unknown" : "failed", text: null, error: reply.error, httpStatus: reply.status, ms: reply.ms };
  const done = (outcome: CallOutcome["outcome"], text: string, error: string | null): CallOutcome => ({ outcome, text, error, httpStatus: reply.status, ms: reply.ms });
  const { result } = reply;
  if (result.resultType === "input_required") return done("tool_error", "", "The tool asked for more information before it would finish. This app does not answer such questions.");
  const text = resultText(result);
  return result.isError === true ? done("tool_error", text, "The tool ran and reported a problem.") : done("done", text, null);
}

/** The answer as text. Pictures, sound and files are named, not kept. */
export function resultText(result: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const item of Array.isArray(result.content) ? result.content.slice(0, 200) : []) {
    if (!isObject(item)) continue;
    const resource = isObject(item.resource) ? item.resource : item;
    if (typeof item.text === "string") parts.push(item.text);
    else if (item.type === "resource" && typeof resource.text === "string") parts.push(resource.text);
    else if (item.type === "resource_link" || item.type === "resource") parts.push(`[A link to ${cleanText(resource.name ?? resource.uri, 200)}, not opened]`);
    else parts.push(`[${item.type === "image" ? "A picture" : item.type === "audio" ? "A sound" : "Something this app cannot show"}, not kept]`);
  }
  if (parts.length === 0 && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent, null, 2));
  return cleanText(parts.join("\n"), MAX_RESULT);
}
