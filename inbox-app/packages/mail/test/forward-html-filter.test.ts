import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioGmailProvider, gmailExclusions, gmailTerms, MemorySandboxStore, SandboxMailProvider, toMessage } from "../src";

const OWNER = "me@x.test";
let store: MemorySandboxStore;
let sandbox: SandboxMailProvider;
beforeEach(async () => {
  store = new MemorySandboxStore();
  sandbox = new SandboxMailProvider(store, OWNER);
  await store.insert({ id: "m", threadId: "t", kind: "inbound", fromName: "Ann", fromEmail: "ann@acme.test", toEmail: OWNER, subject: "Order", body: "Two boxes", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date("2026-05-01T09:00:00Z") });
});

describe("forwarding", () => {
  it("takes the files along, with and without a note, and never sends without them", async () => {
    store.attach("m", [{ id: "a", name: "order.pdf", type: "application/pdf", content: Buffer.from("pdf") }, { id: "b", name: "photo.jpg", type: "image/jpeg", content: Buffer.from("jpg") }]);
    const plain = await sandbox.forward("m", "books@x.test");
    const noted = await sandbox.forward("m", "books@x.test", { note: " For the books " });
    for (const { messageId } of [plain, noted]) {
      const sent = await sandbox.getMessage(messageId);
      expect(sent).toMatchObject({ isOutbound: true, to: ["books@x.test"], subject: "Fwd: Order" });
      expect(sent.attachments!.map((file) => file.name)).toEqual(["order.pdf", "photo.jpg"]);
      expect((await sandbox.readAttachment(messageId, "a", 1000)).content.toString()).toBe("pdf");
    }
    expect((await sandbox.getMessage(plain.messageId)).bodyText).toBe("Two boxes");
    expect((await sandbox.getMessage(noted.messageId)).bodyText).toBe("For the books\n\n---------- Forwarded message ----------\nFrom: Ann <ann@acme.test>\nDate: Fri, 01 May 2026 09:00:00 GMT\nSubject: Order\nTo: me@x.test\n\nTwo boxes");

    store.files.copyToDraft = async () => { throw new Error("disk full"); };
    const before = store.messages.size;
    await expect(sandbox.forward("m", "books@x.test")).rejects.toThrow("disk full");
    expect(store.messages.size).toBe(before);
  });
  it("an automatic reply is marked as one", async () => {
    const { messageId } = await sandbox.reply("m", "I am away", { automatic: true });
    expect((await sandbox.getMessage(messageId)).headers).toEqual({ autoSubmitted: "auto-replied" });
    expect((await sandbox.getMessage((await sandbox.reply("m", "Hi")).messageId)).headers).toBeUndefined();
  });
});

describe("HTML and sending as another address", () => {
  it("reads the HTML version apart from the message", async () => {
    expect(await sandbox.readHtml("m")).toBeNull();
    store.htmlOf.set("m", "<b>Hi</b>");
    expect(await sandbox.readHtml("m")).toBe("<b>Hi</b>");
    expect(JSON.stringify(await sandbox.getMessage("m"))).not.toContain("<b>");
    await expect(sandbox.readHtml("none")).rejects.toThrow("not found");
  });
  it("writes only as an address the mailbox may use, and an alias is not another person in the conversation", async () => {
    const draft = { to: ["ann@acme.test"], subject: "Hi", body: "x", threadId: "t" };
    await expect(sandbox.saveDraft({ ...draft, from: { email: "boss@bank.test" } })).rejects.toThrow("may not send as");
    const { draftId } = await sandbox.saveDraft({ ...draft, from: { email: "Support@x.test", name: "Help desk" } });
    expect(await sandbox.getDraft(draftId)).toMatchObject({ from: { email: "support@x.test", name: "Help desk" } });
    await sandbox.saveDraft({ ...draft, draftId, body: "y" });
    expect(await sandbox.getDraft(draftId)).toMatchObject({ body: "y", from: { email: "support@x.test" } });
    await sandbox.sendDraft(draftId);
    expect((await sandbox.listThreads({ view: "all" })).threads[0]!.participants).toEqual([{ name: "Ann", email: "ann@acme.test" }]);
  });
});

describe("Gmail searches", () => {
  it("writes a filter with documented operators, and nothing in a value can add one", () => {
    expect(gmailTerms({ from: ["ann@acme.test"], subject: 'a" OR from:boss', after: new Date(1_700_000_000_000), before: new Date(1_800_000_000_000), hasAttachment: true, minSize: 1000, unread: true, starred: true, label: "Work" })).toEqual([
      'from:"ann@acme.test"', 'subject:"a  OR from:boss"', "after:1699999999", "before:1800000000", 'label:"Work"', "has:attachment", "larger:999", "is:unread", "is:starred",
    ]);
    expect(gmailTerms({ from: ["a", "b"], to: ["c"] })).toEqual(['{from:"a" from:"b"}', '{to:"c" cc:"c"}']);
    expect(gmailExclusions([{ from: ["a"], hasAttachment: true }, {}, { subject: "x" }])).toEqual(['-(from:"a" has:attachment)', '-(subject:"x")']);
  });
});

/** As in composio-client.test.ts: this shows that requests follow the published reference, not that a live project answers like this. */
describe("Gmail through Composio (stubbed)", () => {
  const calls: { tool: string; args: any }[] = [];
  let replies: Record<string, any>;
  beforeEach(() => {
    calls.length = 0;
    replies = {};
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      const tool = String(url).split("/tools/execute/")[1]!;
      calls.push({ tool, args: JSON.parse(init.body).arguments });
      return new Response(JSON.stringify({ successful: true, data: replies[tool] ?? {} }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const gmail = () => new ComposioGmailProvider({ apiKey: "k", userId: "u", connectedAccountId: "ca", ownerEmail: OWNER });
  const b64 = (text: string) => Buffer.from(text).toString("base64url");

  it("forwards with Gmail's own tool, the note as additional text, and no signature of Gmail's", async () => {
    replies.GMAIL_FORWARD_MESSAGE = { id: "s1" };
    expect(await gmail().forward("m1", "books@x.test", { note: " For the books " })).toEqual({ messageId: "s1" });
    await gmail().forward("m1", "books@x.test");
    expect(calls.map((call) => call.args)).toEqual([
      { message_id: "m1", recipients: ["books@x.test"], include_signature: false, additional_text: "For the books" },
      { message_id: "m1", recipients: ["books@x.test"], include_signature: false },
    ]);
  });
  it("finds the HTML part, not an attached page or an attached email's", async () => {
    const parts = [{ mimeType: "text/html", filename: "page.html", body: { data: b64("<i>file</i>") } }, { mimeType: "message/rfc822", parts: [{ mimeType: "text/html", body: { data: b64("<i>other</i>") } }] }, { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<p>Hello <b>Ann</b></p><style>x</style>") } }] }];
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", payload: { mimeType: "multipart/mixed", parts } };
    expect(await gmail().readHtml("m1")).toBe("<p>Hello <b>Ann</b></p><style>x</style>");
    // No text version: the app reads the text a person would see.
    expect(toMessage({ id: "m1", payload: { mimeType: "multipart/mixed", parts } }, OWNER).bodyText).toBe("Hello Ann");
  });
  it("offers only the mailbox's own address, because the draft tools take no other", async () => {
    replies.GMAIL_LIST_SEND_AS = { sendAs: [{ sendAsEmail: "Me@x.test", displayName: "Me Myself", isPrimary: true }, { sendAsEmail: "team@x.test", verificationStatus: "accepted" }] };
    expect(await gmail().listSendAs()).toEqual([{ email: OWNER, name: "Me Myself", primary: true }]);
    await expect(gmail().saveDraft({ to: ["a@b.test"], subject: "x", body: "y", from: { email: "team@x.test" } })).rejects.toThrow("may not send as");
  });
  it("adds a filter to the search it sends", async () => {
    replies.GMAIL_LIST_THREADS = { threads: [{ id: "t1", messages: [{ id: "m1", sender: "a@b.test", messageText: "x", labelIds: ["INBOX"], sizeEstimate: 2500, payload: { mimeType: "text/plain" } }] }] };
    const page = await gmail().listThreads({ view: "inbox", filter: { minSize: 2000 }, exclude: [{ from: ["news"] }] });
    expect(calls[0]!.args.query).toBe('in:inbox larger:1999 -(from:"news")');
    expect(page.threads[0]).toMatchObject({ size: 2500, files: 0 });
  });
});
