import { createServer as createHttp } from "node:http";
import { connect, createServer, type AddressInfo, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGuard } from "../src";

/** The far side: an echo, behind a stand-in for the network's own proxy. It notes what it was asked for. */
const asked: string[] = [];
let echo: Server;
let upstream: ReturnType<typeof createHttp>;
const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
beforeAll(async () => {
  echo = createServer((socket) => void socket.pipe(socket));
  await new Promise<void>((done) => echo.listen(0, "127.0.0.1", done));
  upstream = createHttp();
  upstream.on("connect", (request, client) => {
    asked.push(request.url!);
    const far = connect(portOf(echo), "127.0.0.1", () => { client.write("HTTP/1.1 200 OK\r\n\r\n"); client.pipe(far).pipe(client); });
    client.on("error", () => far.destroy());
    far.on("error", () => client.destroy());
  });
  await new Promise<void>((done) => upstream.listen(0, "127.0.0.1", done));
});
afterAll(() => { echo.close(); upstream.close(); });

const PUBLIC = "93.184.216.34";
const names: Record<string, string[]> = { "good.test.com": [PUBLIC], "inside.test.com": ["10.0.0.5"], "mixed.test.com": [PUBLIC, "169.254.169.254"] };

/** Ask the guard for a tunnel, send "hi" through it and give back everything that came. */
async function ask(port: number, first: string): Promise<string> {
  return new Promise((done, fail) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(first));
    let all = "";
    socket.on("data", (part) => {
      all += part;
      if (all.endsWith("200 OK\r\n\r\n")) socket.write("hi");
      else if (all.endsWith("hi")) socket.end();
    });
    socket.on("close", () => done(all));
    socket.on("error", fail);
  });
}
const tunnel = (target: string) => `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

describe("the guard in front of a local browser", () => {
  it("opens a tunnel to a public address and nothing else", async () => {
    const guard = await startGuard({ isPublic: (address) => address === PUBLIC, resolve: async (host) => (names[host] ?? []).map((address) => ({ address })), upstream: `http://127.0.0.1:${portOf(upstream)}` });
    try {
      expect(await ask(guard.port, tunnel("good.test.com:443"))).toBe("HTTP/1.1 200 OK\r\n\r\nhi");
      expect(asked).toEqual(["good.test.com:443"]);
      for (const target of ["inside.test.com:443", "mixed.test.com:443", "127.0.0.1:443", "localhost:443", "[::1]:443", "good.test.com:5432", "good.test.com:80", "169.254.169.254:443"]) expect(await ask(guard.port, tunnel(target)), target).toMatch(/^HTTP\/1\.1 (403|400)/);
      expect(await ask(guard.port, tunnel("nowhere.test.com:443"))).toMatch(/^HTTP\/1\.1 502/);
      // Plain http through the proxy is refused, whatever the address.
      expect(await ask(guard.port, "GET http://good.test.com/ HTTP/1.1\r\nHost: good.test.com\r\nConnection: close\r\n\r\n")).toMatch(/^HTTP\/1\.1 403/);
      expect(asked).toHaveLength(1);
    } finally {
      guard.close();
    }
  });
});
