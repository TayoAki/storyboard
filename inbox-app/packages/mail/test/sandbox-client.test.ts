import { beforeEach, describe, expect, it } from "vitest";
import {
  applyMailOp, DraftNotFound, inverseOf, MAIL_OP_NAMES, MemorySandboxStore, readOnly, SandboxMailProvider, THREAD_VIEWS,
  type Inverse, type MailOp, type SandboxMessage,
} from "../src";

const OWNER = "me@x.test";
const T0 = Date.parse("2026-05-01T09:00:00Z");
let store: MemorySandboxStore;
let provider: SandboxMailProvider;

/** Insert a message `minute` minutes after T0. */
async function put(id: string, minute: number, overrides: Partial<SandboxMessage> = {}): Promise<void> {
  const kind = overrides.kind ?? "inbound";
  await store.insert({
    id, threadId: `t_${id}`, kind, fromName: kind === "inbound" ? "Dana Reyes" : null, fromEmail: kind === "inbound" ? "dana@acme.test" : OWNER,
    toEmail: kind === "inbound" ? OWNER : "dana@acme.test", subject: `Subject ${id}`, body: `Body of ${id}`, labels: [], archived: false, isRead: false,
    starred: false, authPass: true, createdAt: new Date(T0 + minute * 60_000), ...overrides,
  });
}

beforeEach(() => {
  store = new MemorySandboxStore();
  provider = new SandboxMailProvider(store, OWNER);
});

const ids = async (input: Parameters<SandboxMailProvider["listThreads"]>[0]) => (await provider.listThreads(input)).threads.map((thread) => thread.threadId);

describe("getMessage: the richer fields", () => {
  it("fills in cc, labels, flags, a snippet and parsed headers", async () => {
    await put("m1", 0, {
      toEmails: [OWNER, "team@x.test"], cc: ["boss@x.test"], labels: ["Receipts"], isRead: true, starred: true, archived: true,
      body: "Line one\n\n> quoted\nLine two",
      headers: { "List-Unsubscribe": "<https://brand.test/u>, <mailto:leave@brand.test>", "List-Id": "News <news.brand.test>", Precedence: "bulk", "Auto-Submitted": "auto-generated" },
    });
    expect(await provider.getMessage("m1")).toMatchObject({
      to: [OWNER, "team@x.test"], cc: ["boss@x.test"], labels: ["Receipts"], isRead: true, isStarred: true, isArchived: true, snippet: "Line one Line two",
      headers: { listUnsubscribe: { url: "https://brand.test/u", mailto: "mailto:leave@brand.test" }, listId: "News <news.brand.test>", precedence: "bulk", autoSubmitted: "auto-generated" },
    });
  });

  it("a plain email has no headers object and empty cc", async () => {
    await put("m1", 0);
    const message = await provider.getMessage("m1");
    expect(message.headers).toBeUndefined();
    expect(message).toMatchObject({ to: [OWNER], cc: [], labels: [], isRead: false, isStarred: false, isArchived: false });
  });
});

describe("listThreads", () => {
  beforeEach(async () => {
    await put("inbox1", 1);
    await put("inbox2", 2, { labels: ["Work"], starred: true });
    await put("arch", 3, { archived: true, labels: ["Receipts"], isRead: true });
    await put("sentonly", 4, { kind: "sent", subject: "Rates please" });
    await put("draftonly", 5, { kind: "draft", toEmail: "new@contact.test", subject: "Hello there", body: "Draft text" });
    // A conversation: received, then answered, then a reply draft.
    await put("conv1", 6, { threadId: "conv", subject: "Quote" });
    await put("conv2", 7, { threadId: "conv", kind: "sent", subject: "Re: Quote" });
    await put("conv3", 8, { threadId: "conv", kind: "draft", subject: "Re: Quote" });
  });

  it("covers every view", async () => {
    expect(THREAD_VIEWS).toEqual(["inbox", "archived", "sent", "drafts", "starred", "trash", "all"]);
    expect(await ids({ view: "inbox" })).toEqual(["conv", "t_inbox2", "t_inbox1"]);
    expect(await ids({ view: "archived" })).toEqual(["t_arch"]);
    expect(await ids({ view: "sent" })).toEqual(["conv", "t_sentonly"]);
    expect(await ids({ view: "drafts" })).toEqual(["conv", "t_draftonly"]);
    expect(await ids({ view: "starred" })).toEqual(["t_inbox2"]);
    expect(await ids({ view: "all" })).toEqual(["conv", "t_draftonly", "t_sentonly", "t_arch", "t_inbox2", "t_inbox1"]);
  });

  it("summarises a conversation", async () => {
    const [conv] = (await provider.listThreads({ view: "inbox" })).threads;
    expect(conv).toEqual({
      threadId: "conv", participants: [{ name: "Dana Reyes", email: "dana@acme.test" }], subject: "Re: Quote", snippet: "Body of conv2",
      latestAt: new Date(T0 + 8 * 60_000), messageCount: 2, unread: true, starred: false, labels: [], hasDraft: true, size: expect.any(Number), files: 0,
    });
  });

  it("summarises a thread that is only a draft from its recipients", async () => {
    const draftOnly = (await provider.listThreads({ view: "drafts" })).threads.find((thread) => thread.threadId === "t_draftonly");
    expect(draftOnly).toMatchObject({ participants: [{ email: "new@contact.test" }], subject: "Hello there", snippet: "Draft text", messageCount: 0, unread: false, hasDraft: true });
  });

  it("a thread moves from inbox to archived only when every received message is archived", async () => {
    await put("conv4", 9, { threadId: "conv", archived: true });
    expect(await ids({ view: "archived" })).toEqual(["t_arch"]);
    await store.update("conv1", { archived: true });
    expect(await ids({ view: "archived" })).toEqual(["conv", "t_arch"]);
    expect(await ids({ view: "inbox" })).toEqual(["t_inbox2", "t_inbox1"]);
  });

  it("filters by label and by text, case-insensitively", async () => {
    expect(await ids({ view: "all", label: "Receipts" })).toEqual(["t_arch"]);
    expect(await ids({ view: "inbox", label: "Receipts" })).toEqual([]);
    expect(await ids({ view: "all", query: "RATES" })).toEqual(["t_sentonly"]);
    expect(await ids({ view: "all", query: "new@contact" })).toEqual(["t_draftonly"]);
    expect(await ids({ view: "all", query: "body of inbox1" })).toEqual(["t_inbox1"]);
    expect(await ids({ view: "all", query: "   " })).toHaveLength(6);
  });

  it("pages with a cursor that stays valid when new mail arrives", async () => {
    const first = await provider.listThreads({ view: "all", limit: 2 });
    expect(first.threads.map((thread) => thread.threadId)).toEqual(["conv", "t_draftonly"]);
    expect(first.nextCursor).toEqual(expect.any(String));

    await put("newer", 60); // arrives between two page loads
    const second = await provider.listThreads({ view: "all", limit: 2, cursor: first.nextCursor! });
    expect(second.threads.map((thread) => thread.threadId)).toEqual(["t_sentonly", "t_arch"]);
    const third = await provider.listThreads({ view: "all", limit: 2, cursor: second.nextCursor! });
    expect(third.threads.map((thread) => thread.threadId)).toEqual(["t_inbox2", "t_inbox1"]);
    expect(third.nextCursor).toBeNull();
  });

  it("breaks ties on the thread id, so equal times never repeat or skip a thread", async () => {
    store = new MemorySandboxStore();
    provider = new SandboxMailProvider(store, OWNER);
    for (const id of ["c", "a", "d", "b"]) await put(id, 0);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await provider.listThreads({ view: "all", limit: 1, cursor });
      seen.push(...result.threads.map((thread) => thread.threadId));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    expect(seen).toEqual(["t_a", "t_b", "t_c", "t_d"]);
  });

  it("clamps the page size and rejects a cursor it did not issue", async () => {
    expect((await provider.listThreads({ view: "all", limit: 0 })).threads).toHaveLength(6); // 0 means the default
    expect((await provider.listThreads({ view: "all", limit: -5 })).threads).toHaveLength(1);
    await expect(provider.listThreads({ view: "all", cursor: "not-a-cursor" })).rejects.toThrow("Invalid cursor");
  });
});

describe("getThread and listLabels", () => {
  it("returns messages oldest first with bodies, recipients and flags, and drafts apart", async () => {
    await put("c1", 1, { threadId: "conv", subject: "Quote", cc: ["boss@x.test"] });
    await put("c2", 2, { threadId: "conv", kind: "sent", subject: "Re: Quote", isRead: true });
    await put("c3", 3, { threadId: "conv", kind: "draft", subject: "Re: Quote", body: "Following up", inReplyTo: "c2" });
    await put("other", 4);

    const thread = await provider.getThread("conv");
    expect(thread.threadId).toBe("conv");
    expect(thread.subject).toBe("Quote");
    expect(thread.messages.map((message) => [message.id, message.isOutbound, message.bodyText])).toEqual([["c1", false, "Body of c1"], ["c2", true, "Body of c2"]]);
    expect(thread.messages[0]).toMatchObject({ to: [OWNER], cc: ["boss@x.test"], isRead: false });
    expect(thread.drafts).toEqual([
      { draftId: "c3", threadId: "conv", inReplyToMessageId: "c2", to: ["dana@acme.test"], cc: [], subject: "Re: Quote", body: "Following up", updatedAt: new Date(T0 + 3 * 60_000), from: { name: undefined, email: OWNER }, attachments: [] },
    ]);
    await expect(provider.getThread("missing")).rejects.toThrow("not found");
  });

  it("lists every label in use, sorted", async () => {
    await put("a", 1, { labels: ["Work", "Receipts"] });
    await put("b", 2, { labels: ["Work"] });
    expect(await provider.listLabels()).toEqual([{ name: "Receipts", type: "user" }, { name: "Work", type: "user" }]);
  });
});

describe("reversible writes", () => {
  const CASES: { op: MailOp; undo: MailOp; changed: Partial<SandboxMessage>; start?: Partial<SandboxMessage> }[] = [
    { op: { op: "add_label", label: "Work" }, undo: { op: "remove_label", label: "Work" }, changed: { labels: ["Work"] } },
    { op: { op: "remove_label", label: "Work" }, undo: { op: "add_label", label: "Work" }, changed: { labels: [] }, start: { labels: ["Work"] } },
    { op: { op: "archive" }, undo: { op: "unarchive" }, changed: { archived: true } },
    { op: { op: "unarchive" }, undo: { op: "archive" }, changed: { archived: false }, start: { archived: true } },
    { op: { op: "mark_read" }, undo: { op: "mark_unread" }, changed: { isRead: true } },
    { op: { op: "mark_unread" }, undo: { op: "mark_read" }, changed: { isRead: false }, start: { isRead: true } },
    { op: { op: "star" }, undo: { op: "unstar" }, changed: { starred: true } },
    { op: { op: "unstar" }, undo: { op: "star" }, changed: { starred: false }, start: { starred: true } },
    { op: { op: "trash" }, undo: { op: "untrash" }, changed: { trashed: true }, start: { trashed: false } },
    { op: { op: "untrash" }, undo: { op: "trash" }, changed: { trashed: false }, start: { trashed: true } },
  ];

  it("covers every operation name", () => {
    expect(CASES.map((c) => c.op.op).sort()).toEqual([...MAIL_OP_NAMES].sort());
  });

  it.each(CASES)("$op.op changes the message, returns its inverse, and the inverse puts it back", async ({ op, undo, changed, start }) => {
    await put("m", 0, start);
    const before = await store.get("m");

    const inverse = await applyMailOp(provider, "m", op);
    expect(inverse).toEqual({ ...undo, messageId: "m" });
    expect(inverse).toEqual(inverseOf("m", op));
    expect(await store.get("m")).toMatchObject(changed);

    // Doing it again changes nothing, so there is nothing to undo.
    expect(await applyMailOp(provider, "m", op)).toBeNull();

    await provider.applyInverse(inverse!);
    expect(await store.get("m")).toEqual(before);
    // Applying the same inverse twice changes nothing more.
    await provider.applyInverse(inverse!);
    expect(await store.get("m")).toEqual(before);
  });

  it("the direct counterparts are callable on their own", async () => {
    await put("m", 0, { labels: ["Work"], archived: true, isRead: true, starred: true });
    expect(await provider.removeLabel("m", "Work")).toEqual({ op: "add_label", messageId: "m", label: "Work" });
    expect(await provider.unarchive("m")).toEqual({ op: "archive", messageId: "m" });
    expect(await provider.markUnread("m")).toEqual({ op: "mark_read", messageId: "m" });
    expect(await provider.unstar("m")).toEqual({ op: "star", messageId: "m" });
    expect(await store.get("m")).toMatchObject({ labels: [], archived: false, isRead: false, starred: false });
    expect(await provider.removeLabel("m", "Never there")).toBeNull();
    await expect(provider.archive("missing")).rejects.toThrow("not found");
  });
});

describe("drafts", () => {
  it("creates a new draft with explicit recipients on a thread of its own", async () => {
    const saved = await provider.saveDraft({ to: ["Dana@Acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Hello", body: "First version" });
    expect(saved).toEqual({ draftId: saved.draftId, created: true, inverse: { op: "delete_draft", draftId: saved.draftId } });
    const draft = await provider.getDraft(saved.draftId);
    expect(draft).toMatchObject({ draftId: saved.draftId, inReplyToMessageId: null, to: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Hello", body: "First version" });
    expect((await provider.getThread(draft!.threadId)).drafts).toHaveLength(1);
    expect(await ids({ view: "drafts" })).toEqual([draft!.threadId]);
  });

  it("puts a reply draft on the conversation, by thread id or by the message it answers", async () => {
    await put("c1", 1, { threadId: "conv" });
    const byMessage = await provider.saveDraft({ inReplyToMessageId: "c1", to: ["dana@acme.test"], subject: "Re: Subject c1", body: "x" });
    expect(await provider.getDraft(byMessage.draftId)).toMatchObject({ threadId: "conv", inReplyToMessageId: "c1" });
    const byThread = await provider.saveDraft({ threadId: "conv", to: ["someone.else@acme.test"], subject: "Re: Subject c1", body: "y" });
    // The recipient is the one given, not the thread's other participant.
    expect(await provider.getDraft(byThread.draftId)).toMatchObject({ threadId: "conv", inReplyToMessageId: null, to: ["someone.else@acme.test"] });
    await expect(provider.saveDraft({ inReplyToMessageId: "missing", to: ["a@b.test"], subject: "s", body: "b" })).rejects.toThrow("not found");
  });

  it("updates a draft in place and reports that nothing can be undone", async () => {
    const { draftId } = await provider.saveDraft({ to: ["dana@acme.test"], subject: "Hello", body: "First" });
    const updated = await provider.saveDraft({ draftId, to: ["sam@acme.test"], cc: ["boss@x.test"], subject: "Hello again", body: "Second" });
    expect(updated).toEqual({ draftId, created: false, inverse: null });
    expect(await provider.getDraft(draftId)).toMatchObject({ to: ["sam@acme.test"], cc: ["boss@x.test"], subject: "Hello again", body: "Second" });
    expect(store.messages.size).toBe(1);
    await expect(provider.saveDraft({ draftId: "missing", to: ["a@b.test"], subject: "s", body: "b" })).rejects.toBeInstanceOf(DraftNotFound);
  });

  it("refuses a draft with no recipient", async () => {
    await expect(provider.saveDraft({ to: [], subject: "s", body: "b" })).rejects.toThrow("at least one recipient");
    await expect(provider.saveDraft({ to: ["  "], subject: "s", body: "b" })).rejects.toThrow("at least one recipient");
  });

  it("createDraft still writes a reply to the sender, as before", async () => {
    await put("c1", 1, { threadId: "conv", subject: "Quote" });
    const { draftId, inverse } = await provider.createDraft("c1", "Thanks!");
    expect(inverse).toEqual({ op: "delete_draft", draftId });
    expect(await store.get(draftId)).toMatchObject({ kind: "draft", threadId: "conv", toEmail: "dana@acme.test", subject: "Re: Quote", body: "Thanks!", fromEmail: OWNER });
  });

  it("deleteDraft removes an unsent draft, is harmless when repeated, and never removes sent mail", async () => {
    const { draftId, inverse } = await provider.saveDraft({ to: ["dana@acme.test"], subject: "Hello", body: "x" });
    await provider.deleteDraft(draftId);
    expect(await provider.getDraft(draftId)).toBeNull();
    await provider.deleteDraft(draftId);
    await provider.applyInverse(inverse!);

    const second = await provider.saveDraft({ to: ["dana@acme.test"], subject: "Hello", body: "x" });
    await provider.sendDraft(second.draftId);
    await provider.deleteDraft(second.draftId);
    await provider.applyInverse(second.inverse!);
    expect(await store.get(second.draftId)).toMatchObject({ kind: "sent" });
  });

  it("sendDraft sends exactly what was saved, once", async () => {
    await put("c1", 1, { threadId: "conv" });
    const { draftId } = await provider.saveDraft({ threadId: "conv", to: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Re: Subject c1", body: "Final text" });
    expect(await provider.sendDraft(draftId)).toEqual({ messageId: draftId });
    expect(await store.get(draftId)).toMatchObject({ kind: "sent", toEmails: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], body: "Final text", threadId: "conv" });
    expect(await provider.getDraft(draftId)).toBeNull();
    const thread = await provider.getThread("conv");
    expect(thread.messages.map((message) => message.id)).toEqual(["c1", draftId]);
    expect(thread.drafts).toEqual([]);
    // A second send finds no draft.
    await expect(provider.sendDraft(draftId)).rejects.toBeInstanceOf(DraftNotFound);
    await expect(provider.sendDraft("missing")).rejects.toBeInstanceOf(DraftNotFound);
  });
});

describe("applyInverse is total", () => {
  it("handles every member of the Inverse union", async () => {
    await put("m", 0, { labels: ["Old"] });
    const { draftId } = await provider.saveDraft({ to: ["dana@acme.test"], subject: "s", body: "b" });
    const all: Inverse[] = [
      { op: "add_label", messageId: "m", label: "New" }, { op: "remove_label", messageId: "m", label: "Old" },
      { op: "archive", messageId: "m" }, { op: "unarchive", messageId: "m" }, { op: "mark_read", messageId: "m" }, { op: "mark_unread", messageId: "m" },
      { op: "star", messageId: "m" }, { op: "unstar", messageId: "m" }, { op: "delete_draft", draftId },
    ];
    for (const inverse of all) await provider.applyInverse(inverse);
    expect(await store.get("m")).toMatchObject({ labels: ["New"], archived: false, isRead: false, starred: false });
    expect(await store.get(draftId)).toBeNull();
  });
});

describe("readOnly", () => {
  it("exposes the read methods and nothing that can change a mailbox", async () => {
    await put("m", 0);
    const reader = readOnly(provider);
    expect(Object.keys(reader).sort()).toEqual(["getDraft", "getMessage", "getThread", "listLabels", "listRecentMessageIds", "listThreads"]);
    expect((await reader.getMessage("m")).id).toBe("m");
    expect((await reader.listThreads({ view: "inbox" })).threads).toHaveLength(1);
    for (const write of ["archive", "saveDraft", "sendDraft", "send", "applyInverse", "deleteDraft", "addLabel"]) expect((reader as any)[write]).toBeUndefined();
  });
});
