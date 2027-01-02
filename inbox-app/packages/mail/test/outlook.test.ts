import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentNotFound, AttachmentTooLarge, ComposioGmailProvider, ComposioOutlookProvider, connectedMailbox, DraftNotFound, moveToFolder } from "../src";
import { outlookVouches, toOutlookMessage } from "../src/outlook-parse";
import { FakeGraph } from "./fake-graph";

const OWNER = "me@x.test";
let graph: FakeGraph;
const provider = () => new ComposioOutlookProvider({ apiKey: "k", userId: "u", connectedAccountId: "ca", ownerEmail: "Me@x.test", waitMs: 0 });
const minute = (n: number) => new Date(Date.parse("2026-05-01T09:00:00Z") + n * 60_000).toISOString();
const folderOf = (id: string) => graph.find(id)!.parentFolderId;
const changes = () => graph.asked.filter((call) => call.method !== "GET" && call.path !== "/$batch");

beforeEach(() => { graph = new FakeGraph(OWNER); vi.stubGlobal("fetch", graph.fetch); });
afterEach(() => vi.unstubAllGlobals());

const PASSED = "spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=acme.test; dkim=pass (signature was verified) header.d=acme.test;dmarc=pass action=none header.from=acme.test;compauth=pass reason=100";
const header = (value: string) => ({ name: "Authentication-Results", value });

describe("outlook: reading", () => {
  it("picks the mailbox of the right service", () => {
    const account = { provider: "composio_outlook", user_id: "u", external_id: "ca", email: OWNER };
    expect(connectedMailbox(account, { COMPOSIO_API_KEY: "k" })).toBeInstanceOf(ComposioOutlookProvider);
    expect(connectedMailbox({ ...account, provider: "composio" }, { COMPOSIO_API_KEY: "k" })).toBeInstanceOf(ComposioGmailProvider);
    expect(() => connectedMailbox(account, {})).toThrow(/not configured/);
    expect(() => connectedMailbox({ ...account, provider: "toString" }, { COMPOSIO_API_KEY: "k" })).toThrow(/Unknown mail provider/);
  });

  it("gives a message in the app's own shape, with an id that lasts", async () => {
    graph.add("a/b=", { fromName: "Dana Reyes", categories: ["Customers"], flag: { flagStatus: "flagged" }, headers: [header(PASSED), { name: "List-Unsubscribe", value: "<https://x.test>" }], files: [{ name: "plan.txt", content: "hello" }, { name: "logo.png", isInline: true }] });
    const message = await provider().getMessage("a/b=");
    expect(message).toMatchObject({
      id: "a/b=", threadId: "conv-a/b=", from: { email: "dana@acme.test", name: "Dana Reyes" }, to: [OWNER], bodyText: "Body of a/b=", isOutbound: false, authPass: true,
      labels: ["Customers"], isRead: false, isArchived: false, isStarred: true, attachments: [{ id: "part-0", name: "plan.txt" }],
    });
    expect(message.attachments).toHaveLength(1);
    for (const call of graph.asked) expect(call.headers.Prefer).toBe('IdType="ImmutableId"');
  });

  it("tells who wrote it by the folder, and never trusts the From line of mail from outside", () => {
    const folders = new Map([["folder-inbox", "inbox"], ["folder-sentitems", "sentitems"]] as const);
    const read = (extra: any) => toOutlookMessage(graph.add("x", { from: OWNER, ...extra }), OWNER, folders).isOutbound;
    expect(read({ folder: "inbox" })).toBe(false);
    expect(read({ folder: "sentitems" })).toBe(true);
    expect(read({ folder: "projects", headers: [header(PASSED)] })).toBe(false);
    expect(read({ folder: "projects" })).toBe(true);
    expect(read({ folder: "projects", from: "dana@acme.test" })).toBe(false);
  });

  it("believes a sender only on Microsoft's own, single and passing check", () => {
    expect(outlookVouches([header(PASSED)])).toBe(true);
    const no = [
      [], [header(PASSED), header(PASSED)], [header(PASSED.replace("dmarc=pass", "dmarc=fail"))], [header(PASSED.replace("compauth=pass", "compauth=fail"))],
      [header("mx.evil.test; dmarc=pass; compauth=pass")], [header('spf=fail smtp.mailfrom="x;dmarc=pass;compauth=pass"')], [header("spf=fail (;dmarc=pass;compauth=pass)")],
      [header("spf=pass smtp.mailfrom=(; dmarc=pass; compauth=pass")], [header("spf=pass; dmarc=pass; dmarc=fail; compauth=pass")],
    ];
    for (const headers of no) expect(outlookVouches(headers), JSON.stringify(headers)).toBe(false);
    expect(outlookVouches(undefined)).toBe(false);
  });

  it("reads files by their place, and says when one is missing or too large", async () => {
    graph.add("m", { files: [{ name: "a.txt", content: "first" }, { name: "b.txt", content: "second" }] });
    const file = await provider().readAttachment("m", "part-1", 1000);
    expect([file.name, file.content.toString(), file.size]).toEqual(["b.txt", "second", 6]);
    await expect(provider().readAttachment("m", "part-7", 1000)).rejects.toThrow(AttachmentNotFound);
    await expect(provider().readAttachment("m", "part-1", 3)).rejects.toThrow(AttachmentTooLarge);
  });

  it("asks again when Outlook is busy, but never repeats a change", async () => {
    graph.add("m");
    let busy = 2;
    graph.intercept = (call) => (call.path === "/me/messages/m" && busy-- > 0 ? { status: 429, data: { error: { message: "slow down" } } } : null);
    expect((await provider().getMessage("m")).id).toBe("m");
    graph.intercept = (call) => (call.method === "PATCH" ? { status: 503, data: {} } : null);
    await expect(provider().markRead("m")).rejects.toThrow(/PATCH/);
    expect(graph.asked.filter((call) => call.method === "PATCH")).toHaveLength(1);
  });

  it("lists recent mail without what was sent, drafted or thrown away", async () => {
    for (const [index, folder] of ["inbox", "sentitems", "drafts", "deleteditems", "junkemail", "archive", "projects"].entries()) graph.add(folder, { folder, at: minute(index) });
    expect(await provider().listRecentMessageIds(10)).toEqual(["projects", "archive", "inbox"]);
    expect(await provider().listRecentMessageIds(1)).toEqual(["projects"]);
  });
});

describe("outlook: conversations", () => {
  const ids = async (input: any) => (await provider().listThreads(input)).threads.map((thread) => thread.threadId);

  it("sums up a whole conversation, whichever folders it is spread over", async () => {
    graph.add("m1", { conversationId: "c", subject: "Plan", at: minute(0), isRead: true, folder: "archive", files: [{ name: "a.txt", content: "x" }] });
    graph.add("m2", { conversationId: "c", subject: "Re: Plan", at: minute(1), from: OWNER, to: ["dana@acme.test"], folder: "sentitems", isRead: true });
    graph.add("m3", { conversationId: "c", subject: "Re: Plan", at: minute(2), categories: ["Customers"] });
    graph.add("gone", { conversationId: "c", at: minute(3), folder: "deleteditems" });
    graph.add("d", { conversationId: "c", at: minute(4), from: OWNER, folder: "drafts" });
    const { threads, nextCursor } = await provider().listThreads({ view: "inbox" });
    expect(threads).toHaveLength(1);
    expect(threads[0]).toMatchObject({ threadId: "c", subject: "Re: Plan", messageCount: 3, unread: true, hasDraft: true, labels: ["Customers"], files: 1, size: 4000, participants: [{ email: "dana@acme.test" }] });
    expect(nextCursor).toBeNull();
    const thread = await provider().getThread("c");
    expect([thread.subject, thread.messages.map((m) => m.id), thread.drafts.map((d) => d.draftId)]).toEqual(["Plan", ["m1", "m2", "m3"], ["d"]]);
    await expect(provider().getThread("nothing")).rejects.toThrow(/not found/);
  });

  it("puts each conversation in the right views", async () => {
    graph.add("in"); graph.add("filed", { folder: "projects", at: minute(1) }); graph.add("arch", { folder: "archive", at: minute(2), flag: { flagStatus: "flagged" } });
    graph.add("sent", { folder: "sentitems", from: OWNER, at: minute(3) }); graph.add("draft", { folder: "drafts", from: OWNER, at: minute(4) });
    graph.add("junk", { folder: "junkemail", at: minute(5) }); graph.add("bin", { folder: "deleteditems", at: minute(6) });
    graph.add("both1", { conversationId: "both", folder: "archive", at: minute(7) }); graph.add("both2", { conversationId: "both", at: minute(8) });
    expect(await ids({ view: "inbox" })).toEqual(["both", "conv-in"]);
    expect(await ids({ view: "archived" })).toEqual(["conv-arch", "conv-filed"]);
    expect(await ids({ view: "sent" })).toEqual(["conv-sent"]);
    expect(await ids({ view: "drafts" })).toEqual(["conv-draft"]);
    expect(await ids({ view: "starred" })).toEqual(["conv-arch"]);
    expect(await ids({ view: "all" })).toEqual(["both", "conv-draft", "conv-sent", "conv-arch", "conv-filed", "conv-in"]);
  });

  it("pages through everything once, also with mail of the same second and mail arriving in between", async () => {
    // 130 emails in 65 conversations; each pair far apart, and every four emails in the same minute.
    for (let n = 0; n < 130; n++) graph.add(`m${n}`, { conversationId: `c${n % 65}`, at: minute(Math.floor(n / 4)) });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const answer = await provider().listThreads({ view: "inbox", limit: 10, cursor });
      seen.push(...answer.threads.map((thread) => thread.threadId));
      if (page === 1) graph.add("late", { conversationId: "late", at: minute(900) });
      if (!answer.nextCursor) break;
      cursor = answer.nextCursor;
    }
    expect(seen).toHaveLength(65);
    expect(new Set(seen).size).toBe(65);
    expect(cursor!.length).toBeLessThan(4000);
  });

  it("filters, leaves out, and does without what Outlook will not sort itself", async () => {
    graph.add("a", { from: "ana@shop.test", categories: ["Bob's"], isRead: false, size: 9_000_000 });
    graph.add("b", { from: "ben@acme.test", isRead: true, at: minute(1), files: [{ name: "x.txt", content: "1" }] });
    graph.add("c", { from: "cleo@acme.test", isRead: false, at: minute(2), subject: "Invoice 7" });
    expect(await ids({ view: "inbox", filter: { from: ["acme"] } })).toEqual(["conv-c", "conv-b"]);
    expect(await ids({ view: "inbox", label: "Bob's" })).toEqual(["conv-a"]);
    expect(await ids({ view: "inbox", filter: { unread: true, subject: "invoice" } })).toEqual(["conv-c"]);
    expect(await ids({ view: "inbox", filter: { hasAttachment: true } })).toEqual(["conv-b"]);
    expect(await ids({ view: "inbox", filter: { minSize: 5_000_000 } })).toEqual(["conv-a"]);
    expect(await ids({ view: "inbox", filter: { after: new Date(minute(1)), before: new Date(minute(2)) } })).toEqual(["conv-b"]);
    expect(await ids({ view: "inbox", exclude: [{ from: ["ana"] }, {}] })).toEqual(["conv-c", "conv-b"]);
    graph.intercept = (call) => (call.path.endsWith("/messages") && (call.query.$filter?.includes("isRead") || call.query.$expand) ? { status: 400, data: { error: { code: "InefficientFilter" } } } : null);
    expect(await ids({ view: "inbox", filter: { unread: true } })).toEqual(["conv-c", "conv-a"]);
  });

  it("searches with words, a page at a time, without showing a conversation twice", async () => {
    for (let n = 0; n < 9; n++) graph.add(`m${n}`, { conversationId: `c${n % 4}`, at: minute(n), subject: n === 8 ? "Nothing" : "Pizza night" });
    const first = await provider().listThreads({ view: "inbox", query: 'piz"za', limit: 3 });
    expect(graph.asked.find((call) => call.query.$search)!.query.$search).toBe('"piz za"');
    expect(first.threads).toHaveLength(0);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await provider().listThreads({ view: "inbox", query: "pizza", limit: 3, cursor });
      seen.push(...page.threads.map((thread) => thread.threadId));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.sort()).toEqual(["c0", "c1", "c2", "c3"]);
  });

  it("does not follow a cursor that leads anywhere else", async () => {
    graph.add("m", { subject: "pizza" });
    for (const next of ["https://evil.test/v1.0/me/messages", "https://graph.microsoft.com/v1.0/users/other/messages", "https://graph.microsoft.com/v1.0/me/drive/root", "https://graph.microsoft.com/v1.0/me/messages/../drive"]) {
      const cursor = Buffer.from(JSON.stringify({ next })).toString("base64url");
      expect((await provider().listThreads({ view: "inbox", query: "pizza", cursor })).threads).toHaveLength(1);
    }
    for (const call of graph.asked) expect(call.path).toMatch(/^\/(\$batch|me\/(mailFolders\/[a-z]+(\/messages)?|messages))$/);
  });
});

describe("outlook: changes and undoing them", () => {
  it("each change has its opposite, and changing nothing says so", async () => {
    const message = graph.add("m");
    const mail = provider();
    for (const [change, check] of [
      [() => mail.addLabel("m", "Receipts"), () => message.categories.includes("Receipts")],
      [() => mail.archive("m"), () => folderOf("m") === "folder-archive"],
      [() => mail.markRead("m"), () => message.isRead],
      [() => mail.star("m"), () => message.flag.flagStatus === "flagged"],
      [() => mail.markSpam("m"), () => folderOf("m") === "folder-junkemail"],
    ] as const) {
      const inverse = await change();
      expect(check()).toBe(true);
      const made = changes().length;
      expect(await change()).toBeNull();
      expect(changes()).toHaveLength(made);
      await mail.applyInverse(inverse!);
      expect(check()).toBe(false);
      expect(folderOf("m")).toBe("folder-inbox");
    }
    expect(graph.categories).toContain("Receipts");
    expect((await mail.listLabels()).map((label) => label.name)).toEqual(["Receipts", "Red category"]);
  });

  it("keeps the other categories, and takes upper and lower case as one", async () => {
    const message = graph.add("m", { categories: ["Red category", "receipts"] });
    expect(await provider().addLabel("m", "Receipts")).toBeNull();
    await provider().removeLabel("m", "Receipts");
    expect(message.categories).toEqual(["Red category"]);
    expect(await provider().removeLabel("m", "Nothing")).toBeNull();
  });

  it("labels the email even when the person's list of categories may not be changed", async () => {
    const message = graph.add("m");
    graph.intercept = (call) => (call.path === "/me/outlook/masterCategories" ? { status: 403, data: { error: { code: "ErrorAccessDenied" } } } : null);
    await provider().addLabel("m", "New");
    expect(message.categories).toEqual(["New"]);
  });

  it("throws away to Deleted Items, and undo brings it back to the very folder it was in", async () => {
    for (const [id, folder] of [["in", "inbox"], ["own", "projects"], ["out", "sentitems"]] as const) {
      graph.add(id, { folder });
      const inverse = await provider().trash(id);
      expect(inverse).toEqual({ op: "untrash", messageId: id, to: `folder-${folder}` });
      expect(folderOf(id)).toBe("folder-deleteditems");
      expect(await provider().trash(id)).toBeNull();
      await provider().applyInverse(inverse!);
      expect(folderOf(id)).toBe(`folder-${folder}`);
      expect(await provider().untrash(id)).toBeNull();
    }
    await provider().trash("in");
    await provider().untrash("in");
    expect(folderOf("in")).toBe("folder-inbox");
  });

  it("shows what was thrown away only in the trash", async () => {
    graph.add("a", { conversationId: "c", at: minute(0) });
    graph.add("b", { conversationId: "c", at: minute(1), folder: "deleteditems", subject: "Gone" });
    graph.add("only", { at: minute(2), folder: "deleteditems" });
    const list = async (view: "inbox" | "trash" | "all") => (await provider().listThreads({ view })).threads.map((thread) => [thread.threadId, thread.messageCount]);
    expect(await list("inbox")).toEqual([["c", 1]]);
    expect(await list("all")).toEqual([["c", 1]]);
    expect(await list("trash")).toEqual([["conv-only", 1], ["c", 1]]);
    const ids = async (id: string, trashed?: boolean) => (await provider().getThread(id, { trashed })).messages.map((message) => [message.id, message.isTrashed === true]);
    expect(await ids("c")).toEqual([["a", false]]);
    expect(await ids("c", true)).toEqual([["b", true]]);
    expect(await ids("conv-only")).toEqual([["only", true]]);
  });

  it("files in a folder and back, and leaves mail in the person's own folders where it is", async () => {
    const message = graph.add("m");
    const inverse = await moveToFolder(provider(), "m", "Bills");
    expect([folderOf("m"), message.categories]).toEqual(["folder-archive", ["Bills"]]);
    await provider().applyInverse(inverse!);
    expect([folderOf("m"), message.categories]).toEqual(["folder-inbox", []]);
    graph.add("own", { folder: "projects" });
    expect(await provider().archive("own")).toBeNull();
  });
});

describe("outlook: drafts and sending", () => {
  it("answers in the conversation, changes the draft, and sends it", async () => {
    graph.add("m", { subject: "Plan" });
    const mail = provider();
    const { draftId, created } = await mail.saveDraft({ inReplyToMessageId: "m", to: ["dana@acme.test"], cc: ["cy@acme.test"], subject: "ignored", body: "Hi" });
    expect(created).toBe(true);
    expect(await mail.getDraft(draftId)).toMatchObject({ threadId: "conv-m", to: ["dana@acme.test"], cc: ["cy@acme.test"], subject: "RE: Plan", body: "Hi" });
    await mail.saveDraft({ draftId, to: ["dana@acme.test"], subject: "RE: Plan", body: "Hi **there**" });
    expect(await mail.getDraft(draftId)).toMatchObject({ cc: [], body: "Hi **there**" });
    expect(await mail.sendDraft(draftId)).toEqual({ messageId: draftId });
    // The sent email has the draft's id: it must never be changed or deleted as a draft.
    expect(await mail.getDraft(draftId)).toBeNull();
    await mail.deleteDraft(draftId);
    expect(graph.find(draftId)).toBeDefined();
    await expect(mail.saveDraft({ draftId, to: ["x@y.test"], subject: "s", body: "b" })).rejects.toThrow(DraftNotFound);
    await expect(mail.sendDraft(draftId)).rejects.toThrow(DraftNotFound);
  });

  it("starts a conversation, answers the last email of one, and refuses another sender or nobody", async () => {
    graph.add("m1", { conversationId: "c" }); graph.add("m2", { conversationId: "c", at: minute(5) });
    await provider().saveDraft({ to: ["a@b.test"], subject: "New", body: "x" });
    expect(changes().at(-1)).toMatchObject({ path: "/me/messages", body: { subject: "New" } });
    await provider().saveDraft({ threadId: "c", to: ["a@b.test"], subject: "s", body: "x" });
    expect(changes().at(-1)!.path).toBe("/me/messages/m2/createReply");
    await expect(provider().saveDraft({ to: [" "], subject: "s", body: "x" })).rejects.toThrow(/recipient/);
    await expect(provider().saveDraft({ to: ["a@b.test"], subject: "s", body: "x", from: { email: "boss@x.test" } })).rejects.toThrow(/may not send as/);
    expect(await provider().listSendAs()).toEqual([{ email: OWNER, name: "Me Myself", primary: true }]);
  });

  it("marks an automatic reply, passes mail on with a note and its files, and leaves no draft behind when refused", async () => {
    graph.add("m", { files: [{ name: "a.txt", content: "x" }] });
    const reply = await provider().reply("m", "Away", { automatic: true });
    expect(graph.find(reply.messageId)).toMatchObject({ isDraft: false, internetMessageHeaders: [{ name: "x-auto-response-suppress", value: "All" }], toRecipients: [{ emailAddress: { address: "dana@acme.test" } }] });
    const forward = graph.find((await provider().forward("m", "cy@acme.test", { note: "See <this>\nplease" })).messageId)!;
    expect(forward.body.content).toBe("<html><body><div>See &lt;this&gt;<br>please</div><br><p>Body of m</p></body></html>");
    expect(forward.attachments).toHaveLength(1);
    const before = graph.mail.length;
    graph.intercept = (call) => (call.path.endsWith("/send") ? { status: 403, data: { error: { code: "ErrorSendAsDenied", message: "no" } } } : null);
    await expect(provider().send({ to: "a@b.test", subject: "s", body: "x" })).rejects.toThrow(/no/);
    expect(graph.mail).toHaveLength(before);
  });

  it("puts files on a draft and takes them off, the same however often it is asked", async () => {
    graph.add("d", { folder: "drafts", files: [{ name: "old.txt", content: "old" }, { name: "stay.txt", content: "stay" }] });
    const mail = provider();
    const stay = (await mail.getDraft("d"))!.attachments!.find((file) => file.name === "stay.txt")!;
    const wish = { keep: [stay], add: [{ id: "1", name: "new.txt", type: "text/plain", content: Buffer.from("new") }] };
    for (let time = 0; time < 2; time++) expect((await mail.setDraftFiles("d", wish)).map((file) => file.name)).toEqual(["stay.txt", "new.txt"]);
    expect(await mail.setDraftFiles("d", { keep: [], add: [] })).toEqual([]);
    await expect(mail.setDraftFiles("nothing", wish)).rejects.toThrow(DraftNotFound);
  });

  it("sends a large file in parts, without the key, and only to Microsoft", async () => {
    graph.add("d", { folder: "drafts" });
    const big = { keep: "all" as const, add: [{ id: "1", name: "big.bin", type: "application/octet-stream", content: Buffer.alloc(7 * 1024 * 1024) }] };
    expect(await provider().setDraftFiles("d", big)).toHaveLength(1);
    expect(graph.uploads.map((part) => part.size).reduce((a, b) => a + b)).toBe(7 * 1024 * 1024);
    expect(graph.uploads.every((part) => part.auth === null)).toBe(true);
    graph.intercept = (call) => (call.path.endsWith("createUploadSession") ? { status: 201, data: { uploadUrl: "https://evil.test/outlook.office.com" } } : null);
    await expect(provider().setDraftFiles("d", big)).rejects.toThrow(/unknown host/);
  });
});

describe("outlook: what changed since", () => {
  it("says which emails are read, and always moves on", async () => {
    const now = Date.now();
    graph.add("old", { lastModifiedDateTime: new Date(now - 3600_000).toISOString() });
    for (let n = 0; n < 5; n++) graph.add(`m${n}`, { lastModifiedDateTime: new Date(now - 60_000 + n * 10_000).toISOString(), isRead: n % 2 === 0 });
    let position = String(now - 70_000);
    const seen = new Map<string, boolean>();
    for (let round = 0; round < 10; round++) {
      const page = await provider().listChanges({ since: position, limit: 3 });
      expect(page.changes).toEqual([]);
      for (const { messageId, read } of page.reads!) seen.set(messageId, read);
      expect(Number(page.position)).toBeGreaterThan(Number(position));
      position = page.position;
      if (!page.more) break;
    }
    expect(Object.fromEntries(seen)).toEqual({ m0: true, m1: false, m2: true, m3: false, m4: true });
    expect(Number(position)).toBeGreaterThanOrEqual(now);
  });
});
