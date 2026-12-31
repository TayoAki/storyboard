import { request } from "node:https";
import { outboundRequest, setOutboundTestNetwork } from "../src";

/** Run by outbound.test.ts in a process that has a proxy set in its environment. */
const [host, port] = process.argv.slice(2) as [string, string];
setOutboundTestNetwork({ resolve: async () => [{ address: "127.0.0.1", family: 4 }], allow: () => true, ca: process.env.TEST_CA, ports: [Number(port)] });
console.log(JSON.stringify(await outboundRequest({ url: `https://${host}:${port}/`, method: "POST", headers: {}, body: "{}", timeoutMs: 3000 })));
await new Promise<void>((done) => request(`https://${host}:${port}/`, () => done()).on("error", () => { console.log("ordinary request failed"); done(); }).end());
process.exit(0);
