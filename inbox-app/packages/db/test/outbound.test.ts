import { spawn } from "node:child_process";
import { createServer as createPlainServer, type Socket } from "node:net";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isPublicAddress } from "@app/mail";
import { outboundRequest, retryAfter, setOutboundTestNetwork, type OutboundRequest } from "../src";
import { makeCertificate, serve, type LocalServer } from "./local-https";

/** The one client that calls addresses users typed, against servers and names that try to turn it on its owner. */
const HOST = "tools.example.com";
const cert = makeCertificate([HOST]);
const open: LocalServer[] = [];
const start = async (...args: Parameters<typeof serve> extends [unknown, ...infer Rest] ? Rest : never) => {
  const server = await serve(cert, ...args);
  open.push(server);
  return server;
};
const only = (address: string) => async () => [{ address, family: address.includes(":") ? 6 : 4 }];
/** The test's own server is reached as if its address were public. */
const allowing = (port: number, extra: Parameters<typeof setOutboundTestNetwork>[0] = {}) =>
  setOutboundTestNetwork({ resolve: only("127.0.0.1"), allow: (address) => address === "127.0.0.1", ca: cert.cert, ports: [port], ...extra });
const post = (port: number, extra: Partial<OutboundRequest> = {}) => outboundRequest({ url: `https://${HOST}:${port}/hook`, method: "POST", headers: { "content-type": "application/json" }, body: "{}", timeoutMs: 1500, ...extra });

let trap: LocalServer;
beforeAll(async () => { trap = await serve(cert, (_request, response) => response.end("inside")); });
afterEach(async () => { setOutboundTestNetwork(null); await Promise.all(open.splice(0).map((server) => server.close())); });
afterAll(() => trap.close());

describe("which addresses are public", () => {
  const inside = [
    "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.100.100.200", "127.0.0.1", "127.255.255.254", "169.254.0.1", "169.254.169.254", "169.254.170.2", "172.16.0.1", "172.31.255.255", "192.0.0.1", "192.0.0.192", "192.0.2.1",
    "192.88.99.1", "192.168.0.1", "198.18.0.1", "198.19.255.255", "198.51.100.1", "203.0.113.1", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255", "168.63.129.16",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:8.8.8.8", "::ffff:7f00:1", "::127.0.0.1", "::ffff:0:127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::8.8.8.8", "64:ff9b:1::1", "100::1", "fc00::1", "fd00:ec2::254", "fd20:ce::254", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1", "ff0e::1",
    "2001::1", "2001:0:7f00:1::", "2001:10::1", "2001:20::1", "2001:db8::1", "2002:7f00:1::1", "2002:a00:1::", "3fff::1", "5f00::1", "2606:4700::1111%lo",
    "", "localhost", "127.1", "0177.0.0.1", "2130706433", "1.2.3", "8.8.8.8 ", "8.8.8.8/8", "::g",
  ];
  it.each(inside)("refuses %j", (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "2606:4700:4700::1111", "2a00:1450:4001:829::200e"])("accepts %s", (address) => expect(isPublicAddress(address)).toBe(true));
});

describe("names that point inside", () => {
  it.each(["127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00:ec2::254"])("never connects to %s", async (address) => {
    setOutboundTestNetwork({ resolve: only(address), ca: cert.cert, ports: [trap.port] });
    expect(await post(trap.port)).toMatchObject({ outcome: "not_sent", permanent: true, error: expect.stringContaining("private") });
    expect(trap.seen).toEqual([]);
  });

  it("refuses a name that mixes public and private addresses, in any order", async () => {
    for (const list of [["93.184.216.34", "127.0.0.1"], ["127.0.0.1", "93.184.216.34"], ["2606:4700:4700::1111", "::1"]]) {
      setOutboundTestNetwork({ resolve: async () => list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })), ca: cert.cert, ports: [trap.port] });
      expect(await post(trap.port)).toMatchObject({ outcome: "not_sent", permanent: true });
    }
    expect(trap.seen).toEqual([]);
  });

  it("asks for the name once and connects to that answer, whatever the name says afterwards (DNS rebinding)", async () => {
    const good = await start((_request, response) => response.end("good"));
    const inside = await start((_request, response) => response.end("inside"), { address: "127.0.0.2", port: good.port });
    let asked = 0;
    // Passes the check on the first question, points inside from the second on.
    allowing(good.port, { resolve: async () => [{ address: asked++ === 0 ? "127.0.0.1" : "127.0.0.2", family: 4 }] });
    expect(await post(good.port)).toMatchObject({ outcome: "answered", status: 200, body: "good" });
    expect(asked).toBe(1);
    // The next request asks again, and the check sees what the name says now.
    expect(await post(good.port)).toMatchObject({ outcome: "not_sent", permanent: true });
    expect(asked).toBe(2);
    expect(inside.seen).toEqual([]);
    expect(good.seen).toHaveLength(1);
  });

  it("copes with a name that is missing, empty or never answers", async () => {
    const cases: [() => Promise<{ address: string; family: number }[]>, string][] = [[async () => { throw new Error("ENOTFOUND"); }, "could not be found"], [async () => [], "could not be found"], [() => new Promise(() => {}), "too long"]];
    for (const [resolve, words] of cases) {
      setOutboundTestNetwork({ resolve });
      expect(await outboundRequest({ url: `https://${HOST}/`, method: "POST", headers: {}, body: "", timeoutMs: 200 })).toMatchObject({ outcome: "not_sent", permanent: false, error: expect.stringContaining(words) });
    }
  });
});

describe("servers that misbehave", () => {
  it("sends exactly what it was given, to the name, and nothing of its own accord", async () => {
    const server = await start((_request, response) => response.end("ok"));
    allowing(server.port);
    expect(await post(server.port, { body: '{"a":"ü"}', headers: { authorization: "Bearer x" } })).toMatchObject({ outcome: "answered", status: 200 });
    expect(server.seen[0]).toMatchObject({ method: "POST", path: "/hook", body: '{"a":"ü"}', headers: { host: `${HOST}:${server.port}`, authorization: "Bearer x", "accept-encoding": "identity" } });
    expect(server.seen[0]!.headers.cookie).toBeUndefined();
  });

  it("never follows a redirect, not even to itself", async () => {
    for (const [status, location] of [[301, "https://127.0.0.1/"], [302, `https://${HOST}:${trap.port}/`], [307, "http://169.254.169.254/latest"], [308, "/again"]] as const) {
      const server = await start((_request, response) => { response.writeHead(status, { location }); response.end(); });
      allowing(server.port, { ports: [server.port, trap.port] });
      expect(await post(server.port)).toMatchObject({ outcome: "answered", status });
      expect(server.seen).toHaveLength(1);
    }
    expect(trap.seen).toEqual([]);
  });

  it("sends nothing when the certificate is for another name or not trusted", async () => {
    const other = await serve(makeCertificate(["other.example.com"]), (_request, response) => response.end("x"));
    open.push(other);
    const server = await start((_request, response) => response.end("x"));
    for (const [port, ca] of [[other.port, cert.cert], [server.port, undefined]] as const) {
      allowing(port, { ca });
      expect(await post(port)).toMatchObject({ outcome: "not_sent", error: expect.stringContaining("certificate") });
    }
    expect([...other.seen, ...server.seen]).toEqual([]);
  });

  it("stops reading at the size limit, however long the server keeps going", async () => {
    const server = await start((_request, response) => {
      const more = () => { while (response.write("x".repeat(64 * 1024))); response.once("drain", more); };
      more();
    });
    allowing(server.port);
    const result = await post(server.port, { maxBytes: 100_000 });
    expect(result).toMatchObject({ outcome: "answered", truncated: true });
    expect(result.outcome === "answered" && result.body.length).toBe(100_000);
  });

  it("does not unpack anything", async () => {
    const server = await start((_request, response) => { response.writeHead(200, { "content-encoding": "gzip" }); response.end(gzipSync("x".repeat(5_000_000))); });
    allowing(server.port);
    expect(await post(server.port)).toMatchObject({ outcome: "answered", truncated: true, body: "" });
  });

  it("gives up on oversized headers", async () => {
    const server = await start((_request, response) => { response.writeHead(200, { "x-long": "x".repeat(40_000) }); response.end("ok"); });
    allowing(server.port);
    expect(await post(server.port)).toMatchObject({ outcome: "unknown" });
  });

  it("has one time limit for everything: silence, slow headers and a slow body", async () => {
    const drip = (write: (response: any) => void) => (_request: unknown, response: any) => { write(response); const timer = setInterval(() => response.write("."), 50); response.on("close", () => clearInterval(timer)); };
    const servers = [await start(() => {}), await start(drip((response) => response.writeHead(200)))];
    for (const server of servers) {
      allowing(server.port);
      const began = Date.now();
      expect(await post(server.port, { timeoutMs: 400 })).toMatchObject({ outcome: "unknown" });
      expect(Date.now() - began).toBeLessThan(1500);
    }
  });

  it("says “unknown” when the connection breaks after sending, and “not sent” when it never opened", async () => {
    const server = await start((_request, response) => response.destroy());
    allowing(server.port);
    expect(await post(server.port)).toMatchObject({ outcome: "unknown" });
    const half = await start((_request, response) => { response.writeHead(200, { "content-length": "100" }); response.write("half"); setTimeout(() => response.destroy(), 20); });
    allowing(half.port);
    expect(await post(half.port)).toMatchObject({ outcome: "unknown" });
    const sockets: Socket[] = [];
    const plain = createPlainServer((socket) => { sockets.push(socket); socket.on("error", () => {}); socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nhi"); });
    await new Promise<void>((done) => plain.listen(0, "127.0.0.1", done));
    const port = (plain.address() as { port: number }).port;
    allowing(port);
    expect(await post(port)).toMatchObject({ outcome: "not_sent" }); // it does not speak TLS
    sockets.forEach((socket) => socket.destroy());
    await new Promise<void>((done) => plain.close(() => done()));
    expect(await post(port)).toMatchObject({ outcome: "not_sent", permanent: false }); // nobody is there
  });

  it("refuses header injection, and never puts the address or a secret in an error", async () => {
    allowing(trap.port);
    const secret = ["abc", "def"].join("-");
    const result = await post(trap.port, { url: `https://${HOST}:${trap.port}/private-path`, headers: { authorization: `Bearer ${secret}\r\nx-evil: 1` } });
    expect(result).toMatchObject({ outcome: "not_sent", permanent: true });
    expect(JSON.stringify(result)).not.toMatch(/abc|private-path|example/);
    expect(trap.seen).toEqual([]);
  });

  it("refuses to send too much, and to be pointed elsewhere in production", async () => {
    allowing(trap.port);
    expect(await post(trap.port, { body: "x".repeat(300_000) })).toMatchObject({ outcome: "not_sent", permanent: true });
    const before = process.env.NODE_ENV;
    try {
      Object.assign(process.env, { NODE_ENV: "production" });
      expect(() => setOutboundTestNetwork({ allow: () => true })).toThrow();
    } finally {
      Object.assign(process.env, { NODE_ENV: before });
    }
  });

  it("does not go through a proxy named in the environment", async () => {
    const server = await start((_request, response) => response.end("direct"));
    const seen: string[] = [];
    const proxy = createPlainServer((socket) => { socket.on("data", (data) => { seen.push(String(data)); socket.destroy(); }); socket.on("error", () => {}); });
    await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
    const address = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./outbound-child.ts", import.meta.url)), HOST, String(server.port)], {
      env: { ...process.env, NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: address, https_proxy: address, HTTP_PROXY: address, ALL_PROXY: address, NO_PROXY: "", no_proxy: "", TEST_CA: cert.cert },
    });
    let output = "";
    child.stdout.on("data", (part) => (output += part));
    child.stderr.on("data", (part) => (output += part));
    await new Promise((done) => child.on("close", done));
    await new Promise<void>((done) => proxy.close(() => done()));
    expect(output).toContain('"body":"direct"');
    // The same process does use the proxy for an ordinary request, so the setting was live.
    expect(output).toContain("ordinary request failed");
    expect(seen.length).toBeGreaterThan(0);
    expect(server.seen).toHaveLength(1);
  });
});

it("reads how long a server asks to wait, within bounds", () => {
  expect(retryAfter({ "retry-after": "30" }, 60)).toBe(30);
  expect(retryAfter({ "retry-after": "999999" }, 60)).toBe(60);
  for (const value of ["-4", "soon", "0", ""]) expect(retryAfter({ "retry-after": value }, 60)).toBeUndefined();
});
