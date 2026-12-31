import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A certificate for made-up names, created on the spot: nothing secret is kept in the repository. */
export function makeCertificate(names: string[]): { key: string; cert: string } {
  const folder = mkdtempSync(join(tmpdir(), "outbound-"));
  try {
    const [key, cert] = [join(folder, "k.pem"), join(folder, "c.pem")];
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", `/CN=${names[0]}`, "-addext", `subjectAltName=${names.map((name) => `DNS:${name}`).join(",")}`, "-keyout", key, "-out", cert], { stdio: "ignore" });
    return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export type Seen = { method: string; path: string; headers: IncomingMessage["headers"]; body: string };
export type LocalServer = { port: number; seen: Seen[]; close(): Promise<void> };

/** An https server on one loopback address that notes every request. */
export async function serve(certificate: { key: string; cert: string }, answer: (request: Seen, response: ServerResponse) => void, options: { address?: string; port?: number } = {}): Promise<LocalServer> {
  const seen: Seen[] = [];
  const listener: RequestListener = (request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part) => parts.push(part));
    request.on("end", () => {
      const entry = { method: request.method ?? "", path: request.url ?? "", headers: request.headers, body: Buffer.concat(parts).toString("utf8") };
      seen.push(entry);
      answer(entry, response);
    });
  };
  const server: Server = createServer(certificate, listener);
  server.on("tlsClientError", () => {});
  await new Promise<void>((done) => server.listen(options.port ?? 0, options.address ?? "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port, seen,
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}
