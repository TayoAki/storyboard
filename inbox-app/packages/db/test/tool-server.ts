import type { ServerResponse } from "node:http";
import { setOutboundTestNetwork } from "../src";
import { makeCertificate, serve, type LocalServer, type Seen } from "./local-https";

/** A small tool server for tests and for running the app by hand. It speaks the current protocol or one of the older ones. */
export const TOOL_HOST = "tools.example.com";
export const toolCertificate = makeCertificate([TOOL_HOST, "hooks.example.com"]);

export type ToolServerOptions = {
  port?: number;
  era?: "modern" | "older";
  /** Answer calls as an event stream that stays open. */
  stream?: boolean;
  secret?: string;
  tools?: Record<string, unknown>[];
  /** Answer a call yourself. Return true when it was answered. */
  onCall?: (args: any, response: ServerResponse, id: unknown, name: string) => boolean | void;
};
export const NOTE_TOOL = {
  name: "add_note", title: "Add a note", description: "Writes a note.", annotations: { readOnlyHint: false },
  inputSchema: { type: "object", required: ["title"], properties: { title: { type: "string", maxLength: 80 }, body: { type: "string", description: "The text" }, folder: { type: "string", enum: ["Inbox", "Leads"], "x-mcp-header": "Folder" }, stars: { type: "integer" } } },
};
export type ToolServer = LocalServer & { url: string; calls: { name: string; arguments: unknown; request: Seen }[]; tools: Record<string, unknown>[]; options: ToolServerOptions };

export async function startToolServer(options: ToolServerOptions = {}): Promise<ToolServer> {
  const calls: ToolServer["calls"] = [];
  const state = { tools: options.tools ?? [NOTE_TOOL] };
  const session = "session-1";
  const server = await serve(toolCertificate, (request, response) => {
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => { response.writeHead(status, { "content-type": "application/json", ...headers }); response.end(JSON.stringify(body)); };
    if (options.secret && request.headers.authorization !== `Bearer ${options.secret}`) return json(401, { error: "no" });
    if (request.method === "DELETE") return json(200, {});
    const message = JSON.parse(request.body);
    const { id, method, params } = message;
    const older = options.era === "older";
    const result = (value: object, headers?: Record<string, string>) => json(200, { jsonrpc: "2.0", id, result: older ? value : { resultType: "complete", ...value } }, headers);
    if (older) {
      if (method === "initialize") return result({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Old notes", version: "0.9" } }, { "mcp-session-id": session });
      if (request.headers["mcp-session-id"] !== session) return json(400, "Bad Request: no session");
      if (method === "notifications/initialized") { response.writeHead(202); return void response.end(); }
    } else {
      if (request.headers["mcp-protocol-version"] !== "2026-07-28" || request.headers["mcp-method"] !== method || params?._meta?.["io.modelcontextprotocol/protocolVersion"] !== "2026-07-28") return json(400, { jsonrpc: "2.0", id, error: { code: -32020, message: "Header mismatch" } });
      if (method === "server/discover") return result({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, ttlMs: 0, cacheScope: "private", _meta: { "io.modelcontextprotocol/serverInfo": { name: "Notes", version: "1.2" } } });
    }
    if (method === "tools/list") return result({ tools: state.tools, ttlMs: 0, cacheScope: "private" });
    if (method === "tools/call") {
      calls.push({ name: params.name, arguments: params.arguments, request });
      if (options.onCall?.(params.arguments, response, id, params.name)) return;
      const answer = { jsonrpc: "2.0", id, result: { resultType: "complete", content: [{ type: "text", text: `Saved “${params.arguments.title}”` }], isError: false } };
      if (!options.stream) return json(200, answer);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(": hello\r\n\r\n");
      response.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } })}\n\n`);
      const text = JSON.stringify(answer);
      response.write(`event: message\nid: 7\ndata: ${text.slice(0, 40)}`);
      setTimeout(() => response.write(`${text.slice(40)}\n\n`), 20); // and the stream is left open
      return;
    }
    json(404, { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  }, { port: options.port });
  return { ...server, url: `https://${TOOL_HOST}:${server.port}/mcp`, calls, options, get tools() { return state.tools; }, set tools(next) { state.tools = next; } };
}

/** Let the outbound client reach these servers, as if their names were public. Everything else is as in real use. */
export const reachServers = (...ports: number[]) => setOutboundTestNetwork({ resolve: async () => [{ address: "127.0.0.1", family: 4 }], allow: (address) => address === "127.0.0.1", ca: toolCertificate.cert, ports });
