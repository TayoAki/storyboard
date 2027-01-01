import { lookup } from "node:dns/promises";
import { connect, type Socket } from "node:net";
import { createServer, type Server } from "node:http";
import { checkBrowseAddress } from "@app/core";

/**
 * A browser on this computer could reach whatever this computer can: the
 * database, a router, a cloud provider's metadata address. So it is given no
 * way out but this small proxy, which connects only to public addresses. The
 * name is looked up here and the connection goes to the very address that was
 * checked, whatever the page does: redirects, frames and scripts included.
 *
 * Only https tunnels are served. Plain http is refused.
 */
export type GuardOptions = {
  isPublic: (address: string) => boolean;
  resolve?: (host: string) => Promise<{ address: string }[]>;
  /** A proxy this network demands, as http://host:port. It is used only after the address passed the check. */
  upstream?: string;
};

export async function startGuard(options: GuardOptions): Promise<{ port: number; close(): void }> {
  const resolve = options.resolve ?? ((host: string) => lookup(host, { all: true, verbatim: true }));
  const server: Server = createServer((_request, response) => void response.writeHead(403).end());
  const open = new Set<Socket>();
  server.on("connect", async (request, client: Socket, head: Buffer) => {
    open.add(client);
    client.on("close", () => open.delete(client));
    client.on("error", () => client.destroy());
    const refuse = (code: number) => client.end(`HTTP/1.1 ${code} Refused\r\n\r\n`);
    const match = /^([^:]+):(\d+)$/.exec(request.url ?? "");
    const address = match && match[2] === "443" ? checkBrowseAddress(`https://${match[1]}`) : null;
    if (!address?.ok) return refuse(403);
    const found = await resolve(address.host).catch(() => []);
    if (found.length === 0) return refuse(502);
    if (!found.every((entry) => options.isPublic(entry.address))) return refuse(403);
    if (client.destroyed) return;
    const upstream = options.upstream ? new URL(options.upstream) : null;
    const target = upstream ? connect(Number(upstream.port || 80), upstream.hostname) : connect(443, found[0]!.address);
    target.setTimeout(20_000, () => target.destroy());
    target.on("error", () => (client.writable ? refuse(502) : client.destroy()));
    target.on("close", () => client.destroy());
    client.on("close", () => target.destroy());
    const join = () => {
      target.setTimeout(0);
      client.write("HTTP/1.1 200 OK\r\n\r\n");
      if (head.length) target.write(head);
      client.pipe(target).pipe(client);
    };
    target.once("connect", () => {
      if (!upstream) return join();
      const login = upstream.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(upstream.username)}:${decodeURIComponent(upstream.password)}`).toString("base64")}\r\n` : "";
      target.write(`CONNECT ${address.host}:443 HTTP/1.1\r\nHost: ${address.host}:443\r\n${login}\r\n`);
      let answer = Buffer.alloc(0);
      const read = (part: Buffer) => {
        answer = Buffer.concat([answer, part]);
        const end = answer.indexOf("\r\n\r\n");
        if (end < 0) return answer.length > 16_384 ? target.destroy() : undefined;
        target.off("data", read);
        if (!/^HTTP\/1\.[01] 200/.test(answer.toString("latin1", 0, 12))) return refuse(502);
        const rest = answer.subarray(end + 4);
        join();
        if (rest.length) client.write(rest);
      };
      target.on("data", read);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  const address = server.address();
  return {
    port: typeof address === "object" && address ? address.port : 0,
    close: () => {
      for (const socket of open) socket.destroy();
      server.close();
    },
  };
}
