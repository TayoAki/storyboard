import { createServer } from "node:http";
import { FakeStripe } from "../packages/db/test/fake-stripe";

/**
 * A stand-in for Stripe on this computer, for trying the billing screens in
 * development without an account:
 *   FAKE_STRIPE_PRICES='{"price_a":{"amount":100}}' STRIPE_WEBHOOK_SECRET=<any text> \
 *     npx tsx scripts/fake-stripe.ts <port> <address of the web app>
 * Start the web app and the worker with STRIPE_API_BASE=http://localhost:<port>,
 * the same secret, any text as STRIPE_SECRET_KEY, and plans that name those
 * prices. Its pages can also be told to fail: /control?card=0, /control?down=1,
 * /control?renew=<subscription>.
 */
const port = Number(process.argv[2] ?? 3795);
const app = process.argv[3] ?? "http://localhost:3000";
const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
const fake = new FakeStripe(JSON.parse(process.env.FAKE_STRIPE_PRICES ?? "{}"), `http://localhost:${port}`);

async function deliver() {
  for (const event of fake.events.splice(0)) {
    const body = JSON.stringify(event);
    const answer = await fetch(`${app}/api/billing/webhook`, { method: "POST", body, headers: { "content-type": "application/json", "stripe-signature": fake.sign(body, secret) } }).catch(() => null);
    console.log(event.type, answer?.status ?? "not delivered");
  }
}
const html = (text: string) => `<!doctype html><meta name="viewport" content="width=device-width"><title>Stand-in for Stripe</title><body style="font:16px system-ui;padding:2rem"><h1>Stand-in for Stripe</h1>${text}`;

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${port}`);
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const page = (text: string) => { response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(html(text)); };
  const go = (to: string) => { response.writeHead(303, { location: to }); response.end(); };
  const [, kind, id] = url.pathname.split("/");
  try {
    if (kind === "v1") {
      const answer = await fake.fetch(url.href, { method: request.method, headers: request.headers as Record<string, string>, body: request.method === "POST" ? Buffer.concat(chunks).toString() : undefined });
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(await answer.text());
    } else if (kind === "pay" && request.method === "POST") {
      const session = fake.sessions.get(id!)!;
      fake.pay(id!);
      go(session.success_url);
    } else if (kind === "pay") page(`<form method="post"><button>Pay (nothing is charged)</button></form><p><a href="${fake.sessions.get(id!)?.cancel_url}">Go back</a></p>`);
    else if (kind === "portal") page(`<p>Asked for: ${url.searchParams.get("task")?.replace(/\W/g, " ")}</p><p><a href="${url.searchParams.get("back")?.replace(/"/g, "")}">Go back</a></p>`);
    else if (kind === "control") {
      if (url.searchParams.has("card")) fake.cardWorks = url.searchParams.get("card") === "1";
      if (url.searchParams.has("down")) fake.down = url.searchParams.get("down") === "1";
      if (url.searchParams.has("renew")) fake.renew(url.searchParams.get("renew") === "last" ? [...fake.subscriptions.keys()].at(-1)! : url.searchParams.get("renew")!);
      if (url.searchParams.has("code")) fake.addCode(url.searchParams.get("code")!, { percent_off: 20, name: "Test discount" });
      page("Done");
    } else page(`<p>${id ? "A document" : "Running"}</p>`);
    if (request.method !== "GET" || kind === "control") await deliver();
  } catch (error) {
    if (fake.down) return void request.destroy();
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`Stand-in for Stripe on http://localhost:${port}`));
