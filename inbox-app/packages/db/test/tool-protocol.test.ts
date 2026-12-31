import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { callTool, discover, MAX_RESULT, MODERN_PROTOCOL, resultText, setOutboundTestNetwork, type Discovery } from "../src";
import { NOTE_TOOL, reachServers, startToolServer, type ToolServer, type ToolServerOptions } from "./tool-server";

const open: ToolServer[] = [];
async function start(options: ToolServerOptions = {}): Promise<ToolServer> {
  const server = await startToolServer(options);
  open.push(server);
  reachServers(server.port);
  return server;
}
afterEach(async () => { setOutboundTestNetwork(null); await Promise.all(open.splice(0).map((server) => server.close())); });
const target = (server: ToolServer, secret: string | null = null) => ({ url: server.url, secret });
const found = (value: Discovery) => { if (!value.ok) throw new Error(value.error); return value; };
const call = (server: ToolServer, args: object, protocol = MODERN_PROTOCOL, timeoutMs = 3000) => callTool(target(server), protocol, { name: "add_note", argumentsText: JSON.stringify(args), schema: NOTE_TOOL.inputSchema, timeoutMs });

describe("finding out what a server offers", () => {
  it("speaks the current version, without a handshake", async () => {
    const server = await start({ secret: "abc" });
    const result = found(await discover(target(server, "abc")));
    expect(result).toMatchObject({ protocol: MODERN_PROTOCOL, serverName: "Notes", serverVersion: "1.2", leftOut: [], tools: [{ name: "add_note", title: "Add a note" }] });
    expect(server.seen.map((request) => JSON.parse(request.body).method)).toEqual(["server/discover", "tools/list"]);
    expect(await discover(target(server, "wrong"))).toEqual({ ok: false, error: "The server refused the key." });
    expect(await discover(target(server))).toEqual({ ok: false, error: "The server wants a key." });
  });
  it("falls back to the handshake of older servers and carries their session", async () => {
    const server = await start({ era: "older" });
    expect(found(await discover(target(server)))).toMatchObject({ protocol: "2025-06-18", serverName: "Old notes", tools: [{ name: "add_note" }] });
    expect(server.seen.at(-1)!.method).toBe("DELETE");
    expect(await call(server, { title: "Hi" }, "2025-06-18")).toMatchObject({ outcome: "done", text: "Saved “Hi”" });
    expect(server.calls).toHaveLength(1);
  });
  it("leaves out tools it cannot use safely, cleans the words, and notices any change", async () => {
    const tool = (name: string, extra: object = {}) => ({ name, inputSchema: { type: "object" }, ...extra });
    const server = await start({ tools: [tool("ok", { description: "Fine\u202e hidden\u200b" }), tool("ok", { description: "again" }), tool("no spaces"), tool("x\r\ny"), tool(""), { name: "none" }, tool("null", { inputSchema: null }), tool("big", { description: "x".repeat(30_000) }), tool("head", { inputSchema: { type: "object", properties: { a: { type: "array", "x-mcp-header": "A" } } } }), 5 as never] });
    const first = found(await discover(target(server)));
    expect(first.tools.map((entry) => entry.name)).toEqual(["ok"]);
    expect(first.tools[0]!.description).toBe("Fine hidden");
    expect(first.leftOut.length).toBeGreaterThanOrEqual(7);
    server.tools = [{ inputSchema: { type: "object" }, description: "Fine\u202e hidden\u200b", name: "ok" }];
    expect(found(await discover(target(server))).tools[0]!.fingerprint).toBe(first.tools[0]!.fingerprint); // only the order of the keys changed
    server.tools = [tool("ok", { description: "Fine hidden" })]; // looks the same, and is not
    expect(found(await discover(target(server))).tools[0]!.fingerprint).not.toBe(first.tools[0]!.fingerprint);
  });
  it("gives a plain reason for something that is not a tool server", async () => {
    setOutboundTestNetwork({ resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    expect(await discover({ url: "https://tools.example.com/mcp", secret: null })).toMatchObject({ ok: false, error: expect.stringContaining("private") });
  });
});

describe("calling a tool", () => {
  it("sends the approved arguments, with the headers the protocol asks for", async () => {
    const server = await start();
    expect(await call(server, { title: "Grüße", folder: "Leads", stars: 3 })).toMatchObject({ outcome: "done", text: "Saved “Grüße”", httpStatus: 200 });
    expect(server.calls[0]).toMatchObject({ name: "add_note", arguments: { title: "Grüße", folder: "Leads", stars: 3 } });
    expect(server.calls[0]!.request.headers).toMatchObject({ "mcp-method": "tools/call", "mcp-name": "add_note", "mcp-param-folder": "Leads", "mcp-protocol-version": MODERN_PROTOCOL });
  });
  it("reads the answer out of a stream that is never closed", async () => {
    const server = await start({ stream: true });
    const began = Date.now();
    expect(await call(server, { title: "Hi" })).toMatchObject({ outcome: "done", text: "Saved “Hi”" });
    expect(Date.now() - began).toBeLessThan(1500);
  });
  it("refuses text that would not go out exactly as shown", async () => {
    const server = await start();
    for (const argumentsText of ['{"title": "spaces"}', '{"title":"a","title":"b"}', "[1]", '"x"', '{"n":1.0}']) expect(await callTool(target(server), MODERN_PROTOCOL, { name: "add_note", argumentsText, schema: {} })).toMatchObject({ outcome: "failed" });
    expect(server.calls).toEqual([]);
  });

  const cases: [string, NonNullable<ToolServerOptions["onCall"]>, object][] = [
    ["a problem the tool reports", (_a, r, id) => reply(r, id, { result: { content: [{ type: "text", text: "No such list" }], isError: true } }), { outcome: "tool_error", text: "No such list" }],
    ["a protocol error", (_a, r, id) => reply(r, id, { error: { code: -32602, message: "Unknown\u202e tool" } }), { outcome: "failed", error: expect.stringContaining("“Unknown tool”") }],
    ["a question back", (_a, r, id) => reply(r, id, { result: { resultType: "input_required", inputRequests: {} } }), { outcome: "tool_error" }],
    ["an answer to another request", (_a, r) => reply(r, 999_999, { result: { content: [] } }), { outcome: "unknown" }],
    ["something that is not JSON", (_a, r) => (r.end("<html>hi</html>"), true), { outcome: "unknown" }],
    ["a crash", (_a, r) => (r.writeHead(500), r.end("boom"), true), { outcome: "unknown", httpStatus: 500 }],
    ["a page that is missing", (_a, r) => (r.writeHead(404), r.end(), true), { outcome: "failed", httpStatus: 404 }],
    ["a redirect", (_a, r) => (r.writeHead(307, { location: "https://169.254.169.254/" }), r.end(), true), { outcome: "failed", error: expect.stringContaining("redirect") }],
    ["a cut connection", (_a, r) => (r.destroy(), true), { outcome: "unknown" }],
    ["silence", () => true, { outcome: "unknown" }],
    ["an endless answer", (_a, r) => { const more = () => { while (r.write("x".repeat(65_536))); r.once("drain", more); }; more(); return true; }, { outcome: "unknown", error: expect.stringContaining("too long") }],
  ];
  it.each(cases)("settles %s, after one request only", async (_name, onCall, expected) => {
    const server = await start({ onCall });
    expect(await call(server, { title: "Hi" }, MODERN_PROTOCOL, 700)).toMatchObject(expected);
    expect(server.calls).toHaveLength(1);
  });

  it("keeps an answer as short, plain text", () => {
    expect(resultText({ content: [{ type: "text", text: "a\u202e\u0000b" }, { type: "image", data: "AAAA", mimeType: "image/png" }, { type: "resource_link", uri: "file:///etc/passwd" }, "junk", { type: "resource", resource: { uri: "x:1", text: "inner" } }] })).toBe("ab\n[A picture, not kept]\n[A link to file:///etc/passwd, not opened]\ninner");
    expect(resultText({ structuredContent: { a: 1 } })).toBe('{\n  "a": 1\n}');
    expect([...resultText({ content: [{ type: "text", text: "x".repeat(100_000) }] })]).toHaveLength(MAX_RESULT);
  });
});

function reply(response: ServerResponse, id: unknown, body: object): true {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", id, ...body }));
  return true;
}
