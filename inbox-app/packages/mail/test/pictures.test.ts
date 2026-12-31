import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo, LookupFunction } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchPicture, fetchPictures, isPublicAddress, PICTURE_LIMITS, pictureUrl, type PictureNetwork } from "../src";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const asked: { url: string; headers: Record<string, unknown> }[] = [];
let folder: string;
let server: Server;
let ca: Buffer;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "pictures-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=pictures.test", "-addext", "subjectAltName=DNS:pictures.test", "-keyout", join(folder, "key.pem"), "-out", join(folder, "cert.pem")], { stdio: "ignore" });
  ca = readFileSync(join(folder, "cert.pem"));
  server = createServer({ key: readFileSync(join(folder, "key.pem")), cert: ca }, (request, response) => {
    asked.push({ url: request.url!, headers: request.headers });
    const send = (type: string, body: Buffer | string, extra = {}) => { response.writeHead(200, { "content-type": type, ...extra }); response.end(body); };
    switch (request.url!.split("?")[0]) {
      case "/ok.png": return send("image/png", PNG);
      case "/redirect": response.writeHead(302, { location: "https://pictures.test/ok.png" }); return void response.end();
      case "/page": return send("text/html", "<script>alert(1)</script>");
      case "/liar.png": return send("image/png", "<svg onload=alert(1)>............");
      case "/svg": return send("image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg'/>");
      case "/packed": return send("image/png", PNG, { "content-encoding": "gzip" });
      case "/said-large": response.writeHead(200, { "content-type": "image/png", "content-length": String(PICTURE_LIMITS.bytes + 1) }); return void response.end(PNG);
      case "/endless": {
        response.writeHead(200, { "content-type": "image/png" });
        response.write(PNG);
        const more = setInterval(() => response.write(Buffer.alloc(200_000)), 1);
        return void response.on("close", () => clearInterval(more));
      }
      case "/cut": response.writeHead(200, { "content-type": "image/png", "content-length": "5000" }); response.write(PNG); return void setTimeout(() => response.destroy(), 30);
      default: response.writeHead(404); return void response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => { server.closeAllConnections(); server.close(); rmSync(folder, { recursive: true }); });

const names = (table: Record<string, string[]>): LookupFunction => ((name: string, _options: unknown, done: any) =>
  table[name] ? done(null, table[name]!.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))) : done(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }))) as LookupFunction;
/** The test server is on this machine, so this one address is let through. Everything else is as in production. */
const local = (table: Record<string, string[]> = { "pictures.test": ["127.0.0.1"] }): PictureNetwork => ({ port: (server.address() as AddressInfo).port, ca, lookup: names(table), allow: (address) => address === "127.0.0.1" || isPublicAddress(address) });

describe("fetching a picture for the reader", () => {
  it("returns a real picture and says nothing about the reader", async () => {
    asked.length = 0;
    expect(await fetchPicture("https://pictures.test/ok.png?id=7", local())).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(asked).toEqual([{ url: "/ok.png?id=7", headers: { host: "pictures.test", accept: "image/png, image/jpeg, image/gif, image/webp", "user-agent": "InboxPictures/1", connection: "close" } }]);
  });

  it.each([["/redirect", "a redirect"], ["/page", "not a picture"], ["/liar.png", "not a picture"], ["/svg", "not a picture"], ["/packed", "a packed answer"], ["/said-large", "too large"], ["/endless", "too large"], ["/none", "answer 404"]])("refuses %s: %s", async (path, reason) => {
    await expect(fetchPicture(`https://pictures.test${path}`, local())).rejects.toThrow(reason);
  });
  it("does not show half a picture", async () => {
    await expect(fetchPicture("https://pictures.test/cut", local())).rejects.toThrow();
  });

  it("refuses private addresses when connecting, whatever name leads to them", async () => {
    asked.length = 0;
    const strict = (table: Record<string, string[]>) => ({ ...local(table), allow: undefined });
    for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) await expect(fetchPicture("https://pictures.test/ok.png", strict({ "pictures.test": [address] })), address).rejects.toThrow("a private address");
    // One private address among public ones is enough.
    await expect(fetchPicture("https://pictures.test/ok.png", strict({ "pictures.test": ["93.184.216.34", "127.0.0.1"] }))).rejects.toThrow("a private address");
    for (const url of ["https://127.0.0.1/ok.png", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://[::ffff:10.0.0.1]/"]) await expect(fetchPicture(url, strict({})), url).rejects.toThrow("a private address");
    expect(asked).toEqual([]);
  });

  it("knows which addresses are public", () => {
    for (const address of ["0.0.0.0", "10.0.0.1", "100.64.1.1", "127.8.8.8", "169.254.1.1", "172.16.0.1", "172.31.255.255", "192.168.0.1", "168.63.129.16", "2620:4f:8000::1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fc00::1", "ff02::1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "2002:7f00:1::", "2001:db8::1", "2001::1", "nonsense", ""]) expect(isPublicAddress(address), address).toBe(false);
    for (const address of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700::1111", "2a00:1450:4001::1"]) expect(isPublicAddress(address), address).toBe(true);
  });

  it("takes https on the usual port only, and tries http as https", () => {
    expect(pictureUrl("http://a.test/x").href).toBe("https://a.test/x");
    for (const url of ["ftp://a.test/x", "https://a.test:8443/x", "http://a.test:8080/x", "https://u:p@a.test/x", "file:///etc/passwd", "x"]) expect(() => pictureUrl(url), url).toThrow();
  });

  it("fetches several, and names the ones it left out", async () => {
    const { pictures, refused } = await fetchPictures(["https://pictures.test/ok.png", "https://pictures.test/page", "https://unknown.test/a.png"], local());
    expect([...pictures.keys()]).toEqual(["https://pictures.test/ok.png"]);
    expect(refused).toEqual(expect.arrayContaining([{ url: "https://pictures.test/page", reason: "not a picture" }, { url: "https://unknown.test/a.png", reason: "could not be reached" }]));
    expect((await fetchPictures(Array.from({ length: 45 }, (_, i) => `https://unknown.test/${i}`), local())).refused.filter((entry) => entry.reason === "too many pictures")).toHaveLength(5);
  });
});
