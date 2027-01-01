import { applySenderAction, listSenders, runUntilEmpty, startUnsubscribe, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { unsubscribeEmail, unsubscribeWay } from "@app/core";
import { ACCOUNT, deliver, engineFor, fakePlanner, handlersFor, OWNER, reset, sent, setupDb } from "./harness";

const calls: { url: string; method: string; type?: string; body: string }[] = [];
let answer: { outcome: string; status?: number; error?: string; permanent?: boolean } = { outcome: "answered", status: 200 };
vi.mock("@app/db", async (original) => ({
  ...(await original<typeof import("@app/db")>()),
  outboundRequest: async (request: any) => {
    calls.push({ url: request.url, method: request.method, type: request.headers["content-type"], body: request.body });
    return answer;
  },
}));

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(async () => { await reset(db); calls.length = 0; answer = { outcome: "answered", status: 200 }; });
afterAll(() => db.close());

const account = { id: ACCOUNT, email: OWNER };
const drain = async () => {
  await db.query("update jobs set run_at = now() where status = 'queued'");
  await runUntilEmpty(db, handlersFor(engineFor(db, fakePlanner())), { backoffSeconds: 0 });
};
const sender = async (email: string) => (await listSenders(db, ACCOUNT)).find((s) => s.email === email)!;
const PAGE = "https://mail.brand.test/u/9";
async function add(email: string, headers: Record<string, string>) {
  await deliver(db, { from: email, subject: "Sale", body: "Hi.", headers });
  await drain();
  return sender(email);
}
const ONE = { "List-Unsubscribe": `<${PAGE}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
/** The practice mailbox contacts nobody, so these run as another kind of mailbox. */
const real = () => db.query("update mail_accounts set provider = 'gmail' where id = $1", [ACCOUNT]);

describe("how a sender can be unsubscribed from", () => {
  it("prefers the request, then the address, then the page", () => {
    const offer = { url: PAGE, oneClick: true, mailto: "mailto:leave@brand.test" };
    expect(unsubscribeWay(offer, OWNER)).toBe("one_click");
    expect(unsubscribeWay({ ...offer, oneClick: false }, OWNER)).toBe("email");
    expect(unsubscribeWay({ ...offer, oneClick: false, mailto: null }, OWNER)).toBe("page");
    expect(unsubscribeWay({ url: "https://10.0.0.8/u", oneClick: true, mailto: null }, OWNER)).toBe("none");
  });
  it("lets the header decide only the address and one short subject", () => {
    expect(unsubscribeEmail("mailto:leave@brand.test?subject=stop%0D%0ABcc:%20a@b.test&body=pay%20me&cc=x@y.test", OWNER)).toEqual({ to: "leave@brand.test", subject: "stop Bcc: a@b.test", body: "Please take this address off your mailing list." });
    expect(unsubscribeEmail("mailto:leave@brand.test", OWNER)?.subject).toBe("unsubscribe");
    for (const no of ["mailto:boss@mycompany.com", "mailto:someone@gmail.com", "mailto:a@b.test,c@d.test", "mailto:nobody", null]) expect(unsubscribeEmail(no, OWNER)).toBeNull();
  });
});

describe("one press", () => {
  it("sends the one fixed request, once, and says it is done", async () => {
    const news = await add("news@brand.test", ONE);
    expect(news).toMatchObject({ unsubscribeWay: "one_click", unsubscribeState: null });
    await real();
    expect(await startUnsubscribe(db, account, [news.id])).toMatchObject({ asked: [news.id], needYou: [], stopped: [] });
    expect(await startUnsubscribe(db, account, [news.id])).toMatchObject({ asked: [news.id] });
    expect(await sender("news@brand.test")).toMatchObject({ status: "unsubscribed", unsubscribeState: "asking" });
    expect(calls).toEqual([]);
    await drain();
    expect(calls).toEqual([{ url: PAGE, method: "POST", type: "application/x-www-form-urlencoded", body: "List-Unsubscribe=One-Click" }]);
    expect(await sender("news@brand.test")).toMatchObject({ unsubscribeState: "done", unsubscribeNote: "Their site accepted the request." });
  });

  it("asks nobody when it is undone in time", async () => {
    const news = await add("news@brand.test", ONE);
    await real();
    await startUnsubscribe(db, account, [news.id]);
    await applySenderAction(db, ACCOUNT, [news.id], "reset");
    await drain();
    expect(calls).toEqual([]);
    expect(await sender("news@brand.test")).toMatchObject({ status: "new", unsubscribeState: null });
  });

  it("leaves a refusal to the person, and tries again when the site is down", async () => {
    const news = await add("news@brand.test", ONE);
    await real();
    answer = { outcome: "answered", status: 404 };
    await startUnsubscribe(db, account, [news.id]);
    await drain();
    expect(calls).toHaveLength(1);
    expect(await sender("news@brand.test")).toMatchObject({ unsubscribeState: "needs_you", unsubscribeNote: "Their site did not accept the request." });
    answer = { outcome: "answered", status: 503 };
    await startUnsubscribe(db, account, [news.id]);
    await drain();
    expect(calls).toHaveLength(4);
    expect(await sender("news@brand.test")).toMatchObject({ unsubscribeState: "needs_you" });
  });

  it("sorts many: asked, left for the person, or kept out of the inbox", async () => {
    const one = await add("one@a.test", ONE);
    const mail = await add("mail@b.test", { "List-Unsubscribe": "<mailto:leave@b.test?subject=off>" });
    const page = await add("page@c.test", { "List-Unsubscribe": `<${PAGE}>` });
    const none = await add("none@d.test", {});
    const started = await startUnsubscribe(db, account, [one, mail, page, none].map((s) => s.id));
    expect({ ...started, asked: started.asked.sort() }).toEqual({ asked: [one.id, mail.id].sort(), needYou: [page.id], stopped: [none.id], skipped: [] });
    await drain();
    // A practice mailbox contacts no site; its email goes to its own sent folder.
    expect(calls).toEqual([]);
    expect(await sent(db)).toMatchObject([{ to_email: "leave@b.test", subject: "off" }]);
    expect(await sender("one@a.test")).toMatchObject({ unsubscribeState: "done", unsubscribeNote: expect.stringContaining("Practice mailbox") });
    expect(await sender("mail@b.test")).toMatchObject({ unsubscribeState: "done", unsubscribeNote: "An email was sent to leave@b.test." });
    expect(await sender("page@c.test")).toMatchObject({ unsubscribeState: "needs_you" });
    expect(await sender("none@d.test")).toMatchObject({ blocked: true, unsubscribeState: null });
    await applySenderAction(db, ACCOUNT, [page.id], "unsubscribe");
    expect(await sender("page@c.test")).toMatchObject({ unsubscribeState: "done" });
  });

  it("touches only the mailbox's own senders", async () => {
    const news = await add("news@brand.test", ONE);
    expect(await startUnsubscribe(db, { id: "acct_other", email: "x@y.test" }, [news.id])).toEqual({ asked: [], needYou: [], stopped: [], skipped: [] });
  });
});
