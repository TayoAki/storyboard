import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposioGmailProvider, dmarcPassed, DraftNotFound, toMessage, type Inverse } from "../src";

/**
 * The Composio adapter has NOT been run against a live project. These tests
 * stub `fetch`: they check that each request uses the tool slug and argument
 * names from Composio's published Gmail tool reference, and that the adapter
 * reads the response shapes it assumes. They cannot show those shapes are right.
 */
type Call = { tool: string; args: Record<string, any> };
let calls: Call[];
/** Tool slug -> canned `data` (or a function of the arguments). A thrown Error becomes a failed execution. */
let replies: Record<string, any>;

const OWNER = "me@x.test";
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const provider = () => new ComposioGmailProvider({ apiKey: "k", userId: "u", connectedAccountId: "ca", ownerEmail: OWNER });
const toolsCalled = () => calls.map((call) => call.tool);
const callsTo = (tool: string) => calls.filter((call) => call.tool === tool);

/** A message the way Composio's Gmail tools return it (Composio's flat fields plus Gmail's payload). */
function gmailMessage(id: string, overrides: Record<string, any> = {}) {
  return {
    messageId: id, threadId: "th1", messageTimestamp: "2026-05-01T09:00:00Z", sender: "Dana Reyes <dana@acme.test>", to: OWNER, subject: `Subject ${id}`,
    messageText: `Body of ${id}`, labelIds: ["INBOX", "UNREAD"], payload: { headers: [] }, ...overrides,
  };
}

const LABELS = { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "CATEGORY_UPDATES", name: "CATEGORY_UPDATES", type: "system" }, { id: "Label_7", name: "Receipts", type: "user" }] };

beforeEach(() => {
  calls = [];
  replies = { GMAIL_LIST_LABELS: LABELS };
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    const tool = String(url).split("/tools/execute/")[1]!;
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ user_id: "u", connected_account_id: "ca" });
    expect(init.headers["x-api-key"]).toBe("k");
    calls.push({ tool, args: body.arguments });
    const reply = replies[tool];
    try {
      const data = typeof reply === "function" ? reply(body.arguments) : (reply ?? {});
      return new Response(JSON.stringify({ successful: true, data }), { status: 200 });
    } catch (error) {
      return new Response(JSON.stringify({ successful: false, error: (error as Error).message }), { status: 200 });
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("composio: messages", () => {
  it("fills the richer fields from Gmail's headers and label ids", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = gmailMessage("m1", {
      labelIds: ["STARRED", "Label_7", "CATEGORY_UPDATES"], // not in the inbox, read, starred
      snippet: "Short preview",
      payload: {
        headers: [
          { name: "Cc", value: '"Boss, The" <boss@x.test>, team@x.test' },
          { name: "List-Unsubscribe", value: "<mailto:leave@brand.test>, <https://brand.test/u?id=1>" },
          { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
          { name: "List-ID", value: "News <news.brand.test>" },
          { name: "Precedence", value: "bulk" },
          { name: "Auto-Submitted", value: "auto-generated" },
          { name: "Authentication-Results", value: "mx.google.com; dmarc=pass header.from=acme.test" },
        ],
      },
    });
    const message = await provider().getMessage("m1");
    expect(callsTo("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID")[0]!.args).toEqual({ message_id: "m1", format: "full" });
    expect(message).toMatchObject({
      id: "m1", threadId: "th1", from: { name: "Dana Reyes", email: "dana@acme.test" }, to: [OWNER], cc: ["boss@x.test", "team@x.test"],
      isOutbound: false, authPass: true, snippet: "Short preview",
      labels: ["Receipts", "CATEGORY_UPDATES"], isRead: true, isStarred: true, isArchived: true,
      headers: { listUnsubscribe: { url: "https://brand.test/u?id=1", mailto: "mailto:leave@brand.test", oneClick: true }, listId: "News <news.brand.test>", precedence: "bulk", autoSubmitted: "auto-generated" },
    });
    expect(message.receivedAt).toEqual(new Date("2026-05-01T09:00:00Z"));
    // Label names were needed, so labels were listed once.
    expect(callsTo("GMAIL_LIST_LABELS")).toHaveLength(1);
  });

  it("does not list labels for a message that only has state labels, and leaves flags unset when Gmail sent no labels", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = gmailMessage("m1");
    expect(await provider().getMessage("m1")).toMatchObject({ labels: [], isRead: false, isStarred: false, isArchived: false });
    expect(callsTo("GMAIL_LIST_LABELS")).toHaveLength(0);

    const bare = toMessage({ id: "m2", threadId: "t", payload: { headers: [{ name: "From", value: "a@b.test" }, { name: "Subject", value: "Hi" }], parts: [{ mimeType: "text/plain", body: { data: b64("Plain body") } }] }, internalDate: "1777626000000" }, OWNER);
    expect(bare).toMatchObject({ id: "m2", from: { email: "a@b.test" }, subject: "Hi", bodyText: "Plain body", snippet: "Plain body", cc: [] });
    expect(bare.isRead).toBeUndefined();
    expect(bare.isArchived).toBeUndefined();
    expect(bare.labels).toBeUndefined();
    expect(bare.headers).toBeUndefined();
    expect(bare.receivedAt).toEqual(new Date(1777626000000));
  });

  it("a message in Sent is outbound and never counts as archived", () => {
    // A calendar part deep inside marks the email; one inside an attached email does not, and no other header of a part is read.
    const calendar = { mimeType: "text/calendar", headers: [{ name: "Content-Type", value: "text/calendar; charset=UTF-8; method=REQUEST" }, { name: "List-Id", value: "<x.test>" }] };
    const mailWith = (parts: unknown[]) => toMessage({ id: "m3", threadId: "t", payload: { headers: [{ name: "From", value: "a@b.test" }], parts }, internalDate: "1777626000000" }, OWNER);
    expect(mailWith([{ mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain" }, calendar] }]).headers).toEqual({ calendar: { method: "request" } });
    expect(mailWith([{ mimeType: "text/plain" }, { mimeType: "message/rfc822", parts: [calendar] }]).headers).toBeUndefined();
    expect(toMessage(gmailMessage("s", { sender: "Someone Else <alias@x.test>", labelIds: ["SENT"] }), OWNER)).toMatchObject({ isOutbound: true, isArchived: false, isRead: true });
  });
});

describe("composio: who an email is really from", () => {
  const google = (rest: string) => `mx.google.com; ${rest}`;
  const forged = { name: "Authentication-Results", value: google("spf=fail smtp.mailfrom=evil.test; dmarc=fail (p=NONE) header.from=x.test") };

  it("does not take a forged owner's address for the owner's own mail", () => {
    const fake = { sender: `Me <${OWNER}>`, payload: { headers: [forged] } };
    expect(toMessage(gmailMessage("f", fake), OWNER)).toMatchObject({ isOutbound: false, authPass: false });
    expect(toMessage(gmailMessage("f", { ...fake, labelIds: undefined }), OWNER)).toMatchObject({ isOutbound: false, authPass: false });
  });
  it("knows the owner's own mail, drafts included, and also when Gmail reported no labels", () => {
    const own = { sender: `Me <${OWNER}>` };
    for (const labelIds of [["SENT"], ["DRAFT"], ["SENT", "INBOX"], undefined]) expect(toMessage(gmailMessage("o", { ...own, labelIds }), OWNER).isOutbound).toBe(true);
  });
  it("believes a DMARC pass only when it is Gmail's own finding", () => {
    for (const yes of [
      google("dkim=pass header.i=@acme.test header.s=s1; spf=pass (google.com: domain of a@acme.test designates 1.2.3.4 as permitted sender) smtp.mailfrom=a@acme.test; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=acme.test"),
      "mx.google.com;\r\n       dmarc=pass header.from=acme.test",
    ]) expect(dmarcPassed(yes), yes).toBe(true);
    for (const no of [
      "", google("dmarc=fail header.from=a.test"), google("spf=pass smtp.mailfrom=a@b.test"),
      google("spf=pass smtp.mailfrom=dmarc=pass@evil.test; dmarc=fail header.from=x.test"),
      google("spf=pass smtp.mailfrom=dmarc=pass@evil.test"),
      google('spf=pass smtp.mailfrom="a; dmarc=pass"@evil.test'),
      google('spf=pass smtp.mailfrom="a\\"; dmarc=pass"@evil.test'),
      google("spf=pass (google.com: domain of a; dmarc=pass b) smtp.mailfrom=a@evil.test"),
      google("spf=pass (x (y); dmarc=pass z) smtp.mailfrom=a@evil.test"),
      google('spf=pass smtp.mailfrom="a; dmarc=pass'), google("spf=pass a); dmarc=pass"),
      google("dmarc=pass header.from=a.test; dmarc=fail header.from=b.test"),
      "evil.test; dmarc=pass header.from=x.test", "dmarc=pass",
    ]) expect(dmarcPassed(no), no).toBe(false);
  });
});

describe("composio: reversible writes", () => {
  const CASES: [method: "archive" | "unarchive" | "markRead" | "markUnread" | "star" | "unstar", before: string[], args: Record<string, string[]>, inverse: string][] = [
    ["archive", ["INBOX"], { remove_label_ids: ["INBOX"] }, "unarchive"],
    ["unarchive", [], { add_label_ids: ["INBOX"] }, "archive"],
    ["markRead", ["UNREAD"], { remove_label_ids: ["UNREAD"] }, "mark_unread"],
    ["markUnread", [], { add_label_ids: ["UNREAD"] }, "mark_read"],
    ["star", [], { add_label_ids: ["STARRED"] }, "unstar"],
    ["unstar", ["STARRED"], { remove_label_ids: ["STARRED"] }, "star"],
  ];

  it.each(CASES)("%s reads the labels first, then modifies and returns the inverse", async (method, before, args, inverse) => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", labelIds: before };
    expect(await provider()[method]("m1")).toEqual({ op: inverse, messageId: "m1" });
    expect(toolsCalled()).toEqual(["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "GMAIL_ADD_LABEL_TO_EMAIL"]);
    expect(calls[0]!.args).toEqual({ message_id: "m1", format: "minimal" });
    expect(calls[1]!.args).toEqual({ message_id: "m1", ...args });
  });

  it.each(CASES)("%s returns null and changes nothing when the message is already in that state", async (method, before, args) => {
    const already = args.add_label_ids ? [...before, ...args.add_label_ids] : before.filter((id) => !args.remove_label_ids!.includes(id));
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", labelIds: already };
    expect(await provider()[method]("m1")).toBeNull();
    expect(toolsCalled()).toEqual(["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"]);
  });

  it("throws away to the trash, and undo puts it back in the inbox only if it was there", async () => {
    const mail = provider();
    const now = (...labelIds: string[]) => { replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", labelIds }; };
    const last = () => { const { message_id: _id, ...rest } = callsTo("GMAIL_ADD_LABEL_TO_EMAIL").at(-1)!.args; return rest; };
    now("INBOX", "UNREAD");
    const fromInbox = (await mail.trash("m1"))!;
    expect(last()).toEqual({ add_label_ids: ["TRASH"], remove_label_ids: ["INBOX"] });
    now("Label_7");
    const fromArchive = (await mail.trash("m1"))!;
    now("TRASH");
    expect(await mail.trash("m1")).toBeNull();
    await mail.applyInverse(fromInbox);
    expect(last()).toEqual({ add_label_ids: ["INBOX"], remove_label_ids: ["TRASH"] });
    await mail.applyInverse(fromArchive);
    expect(last()).toEqual({ remove_label_ids: ["TRASH"] });
    now("TRASH", "SENT");
    await mail.untrash("m1");
    expect(last()).toEqual({ remove_label_ids: ["TRASH"] });
    now("INBOX");
    expect(await mail.untrash("m1")).toBeNull();
  });

  it("leaves thrown away messages out of a conversation, unless the trash is asked for", async () => {
    const messages = [gmailMessage("a"), gmailMessage("b", { labelIds: ["TRASH"] })];
    replies.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = { messages };
    replies.GMAIL_LIST_THREADS = { threads: [{ id: "th1", messages }, { id: "gone", messages: [gmailMessage("c", { labelIds: ["TRASH"] })] }] };
    const ids = async (trashed?: boolean) => (await provider().getThread("th1", { trashed })).messages.map((message) => message.id);
    expect([await ids(), await ids(true)]).toEqual([["a"], ["b"]]);
    const list = async (view: "inbox" | "trash") => (await provider().listThreads({ view })).threads.map((thread) => [thread.threadId, thread.snippet]);
    expect(await list("inbox")).toEqual([["th1", "Body of a"]]);
    expect(await list("trash")).toEqual([["th1", "Body of b"], ["gone", "Body of c"]]);
  });

  it("makes the change anyway when the read does not report labels", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1" };
    expect(await provider().archive("m1")).toEqual({ op: "unarchive", messageId: "m1" });
    expect(callsTo("GMAIL_ADD_LABEL_TO_EMAIL")).toHaveLength(1);
  });

  it("adds a label by name using its id, creating the label only when it does not exist", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", labelIds: ["INBOX"] };
    replies.GMAIL_CREATE_LABEL = { id: "Label_9" };
    const mail = provider();
    expect(await mail.addLabel("m1", "Receipts")).toEqual({ op: "remove_label", messageId: "m1", label: "Receipts" });
    expect(callsTo("GMAIL_CREATE_LABEL")).toHaveLength(0);
    expect(callsTo("GMAIL_ADD_LABEL_TO_EMAIL")[0]!.args).toEqual({ message_id: "m1", add_label_ids: ["Label_7"] });

    expect(await mail.addLabel("m1", "Brand new")).toEqual({ op: "remove_label", messageId: "m1", label: "Brand new" });
    expect(callsTo("GMAIL_CREATE_LABEL")[0]!.args).toEqual({ label_name: "Brand new" });
    expect(callsTo("GMAIL_ADD_LABEL_TO_EMAIL")[1]!.args).toEqual({ message_id: "m1", add_label_ids: ["Label_9"] });
    expect(callsTo("GMAIL_LIST_LABELS")).toHaveLength(1); // cached for the provider's lifetime
  });

  it("removes a label, and never creates one just to remove it", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1", labelIds: ["INBOX", "Label_7"] };
    const mail = provider();
    expect(await mail.removeLabel("m1", "Receipts")).toEqual({ op: "add_label", messageId: "m1", label: "Receipts" });
    expect(callsTo("GMAIL_ADD_LABEL_TO_EMAIL")[0]!.args).toEqual({ message_id: "m1", remove_label_ids: ["Label_7"] });
    expect(await mail.removeLabel("m1", "No such label")).toBeNull();
    expect(callsTo("GMAIL_CREATE_LABEL")).toHaveLength(0);
  });

  it("applyInverse handles every member of the Inverse union", async () => {
    // Each read reports the opposite state, so every inverse has something to do.
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { id: "m1" };
    const all: Inverse[] = [
      { op: "add_label", messageId: "m1", label: "Receipts" }, { op: "remove_label", messageId: "m1", label: "Receipts" },
      { op: "archive", messageId: "m1" }, { op: "unarchive", messageId: "m1" }, { op: "mark_read", messageId: "m1" }, { op: "mark_unread", messageId: "m1" },
      { op: "star", messageId: "m1" }, { op: "unstar", messageId: "m1" }, { op: "delete_draft", draftId: "r1" },
    ];
    const mail = provider();
    for (const inverse of all) await mail.applyInverse(inverse);
    expect(callsTo("GMAIL_ADD_LABEL_TO_EMAIL").map((call) => { const { message_id: _id, ...rest } = call.args; return rest; })).toEqual([
      { add_label_ids: ["Label_7"] }, { remove_label_ids: ["Label_7"] }, { remove_label_ids: ["INBOX"] }, { add_label_ids: ["INBOX"] },
      { remove_label_ids: ["UNREAD"] }, { add_label_ids: ["UNREAD"] }, { add_label_ids: ["STARRED"] }, { remove_label_ids: ["STARRED"] },
    ]);
    expect(callsTo("GMAIL_DELETE_DRAFT")[0]!.args).toEqual({ draft_id: "r1" });
  });
});

describe("composio: threads and labels", () => {
  it("lists threads with the view's query, a page size and the cursor, and summarises each thread", async () => {
    replies.GMAIL_LIST_THREADS = {
      nextPageToken: "tok2",
      threads: [
        {
          id: "th1", snippet: "from the list",
          messages: [
            gmailMessage("m2", { sender: `Me <${OWNER}>`, to: "dana@acme.test, sam@acme.test", labelIds: ["SENT"], messageTimestamp: "2026-05-02T09:00:00Z", subject: "Re: Quote" }),
            gmailMessage("m1", { subject: "Quote", labelIds: ["INBOX", "UNREAD", "Label_7"] }),
            gmailMessage("d1", { sender: `Me <${OWNER}>`, labelIds: ["DRAFT"], messageTimestamp: "2026-05-03T09:00:00Z" }),
          ],
        },
      ],
    };
    const page = await provider().listThreads({ view: "inbox", label: "Receipts", query: "from:dana", cursor: "tok1", limit: 500 });
    expect(callsTo("GMAIL_LIST_THREADS")[0]!.args).toEqual({ query: 'in:inbox label:"Receipts" from:dana', max_results: 100, verbose: true, page_token: "tok1" });
    expect(page.nextCursor).toBe("tok2");
    expect(page.threads).toEqual([
      {
        threadId: "th1", participants: [{ name: "Dana Reyes", email: "dana@acme.test" }, { email: "sam@acme.test" }], subject: "Re: Quote", snippet: "Body of m2",
        latestAt: new Date("2026-05-03T09:00:00Z"), messageCount: 2, unread: true, starred: false, labels: ["Receipts"], hasDraft: true,
      },
    ]);
  });

  it.each([
    ["inbox", "in:inbox"], ["archived", "-in:inbox -in:sent -in:drafts -in:chats"], ["sent", "in:sent"], ["drafts", "in:drafts"], ["starred", "is:starred"], ["trash", "in:trash"], ["all", "-in:chats"],
  ] as const)("view %s searches %s", async (view, query) => {
    replies.GMAIL_LIST_THREADS = { threads: [] };
    expect(await provider().listThreads({ view })).toEqual({ threads: [], nextCursor: null });
    expect(callsTo("GMAIL_LIST_THREADS")[0]!.args).toEqual({ query, max_results: 25, verbose: true });
  });

  it("fetches a thread that came without messages, and drops archived-view threads that still have inbox mail", async () => {
    replies.GMAIL_LIST_THREADS = { threads: [{ id: "bare" }, { id: "mixed", messages: [gmailMessage("x1", { labelIds: [] }), gmailMessage("x2", { labelIds: ["INBOX"] })] }] };
    replies.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = { messages: [gmailMessage("b1", { labelIds: [] })] };
    const page = await provider().listThreads({ view: "archived" });
    expect(page.threads.map((thread) => thread.threadId)).toEqual(["bare"]);
    expect(callsTo("GMAIL_FETCH_MESSAGE_BY_THREAD_ID")[0]!.args).toEqual({ thread_id: "bare" });
  });

  it("getThread orders messages, follows page tokens, and attaches the thread's drafts by draft id", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = (args: any) =>
      args.page_token === "p2"
        ? { messages: [gmailMessage("m1", { subject: "Quote", messageTimestamp: "2026-05-01T09:00:00Z" })] }
        : { nextPageToken: "p2", messages: [gmailMessage("d1", { labelIds: ["DRAFT"] }), gmailMessage("m2", { subject: "Re: Quote", messageTimestamp: "2026-05-02T09:00:00Z" })] };
    replies.GMAIL_LIST_DRAFTS = { drafts: [{ id: "r-other", message: { id: "zz", threadId: "elsewhere" } }, { id: "r-1", message: { id: "d1", threadId: "th1" } }] };
    replies.GMAIL_GET_DRAFT = {
      id: "r-1",
      message: { id: "d1", threadId: "th1", internalDate: "1777626000000", payload: { headers: [{ name: "To", value: "dana@acme.test" }, { name: "Cc", value: "boss@x.test" }, { name: "Subject", value: "Re: Quote" }], parts: [{ mimeType: "text/plain", body: { data: b64("Draft text") } }] } },
    };
    const thread = await provider().getThread("th1");
    expect(callsTo("GMAIL_FETCH_MESSAGE_BY_THREAD_ID").map((call) => call.args)).toEqual([{ thread_id: "th1" }, { thread_id: "th1", page_token: "p2" }]);
    expect(thread.subject).toBe("Quote");
    expect(thread.messages.map((message) => message.id)).toEqual(["m1", "m2"]);
    expect(thread.drafts).toEqual([{ draftId: "r-1", threadId: "th1", inReplyToMessageId: null, to: ["dana@acme.test"], cc: ["boss@x.test"], subject: "Re: Quote", body: "Draft text", updatedAt: new Date(1777626000000), attachments: [] }]);
    expect(callsTo("GMAIL_GET_DRAFT").map((call) => call.args)).toEqual([{ draft_id: "r-1", format: "full" }]);
  });

  it("getThread does not look for drafts on a thread without one, and reports a missing thread", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = { messages: [gmailMessage("m1")] };
    expect((await provider().getThread("th1")).drafts).toEqual([]);
    expect(callsTo("GMAIL_LIST_DRAFTS")).toHaveLength(0);
    replies.GMAIL_FETCH_MESSAGE_BY_THREAD_ID = { messages: [] };
    await expect(provider().getThread("gone")).rejects.toThrow("not found");
  });

  it("listLabels returns user labels and categories by name, never state labels", async () => {
    expect(await provider().listLabels()).toEqual([{ name: "CATEGORY_UPDATES", type: "system" }, { name: "Receipts", type: "user" }]);
  });
});

describe("composio: drafts", () => {
  it("creates a new draft with every recipient and its subject", async () => {
    replies.GMAIL_CREATE_EMAIL_DRAFT = { id: "r-9" };
    expect(await provider().saveDraft({ to: ["dana@acme.test", "sam@acme.test"], cc: ["boss@x.test"], subject: "Hello", body: "Text" })).toEqual({
      draftId: "r-9", created: true, inverse: { op: "delete_draft", draftId: "r-9" },
    });
    expect(calls[0]).toEqual({ tool: "GMAIL_CREATE_EMAIL_DRAFT", args: { recipient_email: "dana@acme.test", extra_recipients: ["sam@acme.test"], cc: ["boss@x.test"], body: "Text", is_html: false, include_signature: false, subject: "Hello" } });
  });

  it("sends HTML only for a text with formatting in it", async () => {
    replies.GMAIL_CREATE_EMAIL_DRAFT = { id: "r-9" };
    await provider().saveDraft({ to: ["dana@acme.test"], subject: "Hello", body: "This is **important** & <new>" });
    expect(calls[0]!.args).toMatchObject({ is_html: true, body: expect.stringContaining("<strong>important</strong> &amp; &lt;new&gt;") });
  });

  it("a draft on a thread sends the thread id and no subject (a subject would start a new thread)", async () => {
    replies.GMAIL_CREATE_EMAIL_DRAFT = { draft: { id: "r-9" } };
    await provider().saveDraft({ threadId: "th1", to: ["dana@acme.test"], subject: "Re: Quote", body: "Text" });
    expect(calls[0]!.args).toEqual({ recipient_email: "dana@acme.test", body: "Text", is_html: false, include_signature: false, thread_id: "th1" });

    // Given only the message being answered, the thread is looked up from it.
    calls = [];
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = gmailMessage("m1", { threadId: "th-from-message" });
    await provider().saveDraft({ inReplyToMessageId: "m1", to: ["dana@acme.test"], subject: "Re: Quote", body: "Text" });
    expect(toolsCalled()).toEqual(["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "GMAIL_CREATE_EMAIL_DRAFT"]);
    expect(calls[1]!.args).toMatchObject({ thread_id: "th-from-message" });
  });

  it("updates an existing draft and maps a missing one to DraftNotFound", async () => {
    expect(await provider().saveDraft({ draftId: "r-1", to: ["dana@acme.test"], subject: "Hello again", body: "Second" })).toEqual({ draftId: "r-1", created: false, inverse: null });
    expect(calls[0]).toEqual({ tool: "GMAIL_UPDATE_DRAFT", args: { draft_id: "r-1", recipient_email: "dana@acme.test", subject: "Hello again", body: "Second", is_html: false, include_signature: false } });
    replies.GMAIL_UPDATE_DRAFT = () => { throw new Error("Requested entity was not found."); };
    await expect(provider().saveDraft({ draftId: "r-gone", to: ["dana@acme.test"], subject: "s", body: "b" })).rejects.toBeInstanceOf(DraftNotFound);
  });

  it("refuses a draft without a recipient or without a returned id", async () => {
    await expect(provider().saveDraft({ to: [], subject: "s", body: "b" })).rejects.toThrow("at least one recipient");
    expect(calls).toHaveLength(0);
    replies.GMAIL_CREATE_EMAIL_DRAFT = {};
    await expect(provider().saveDraft({ to: ["a@b.test"], subject: "s", body: "b" })).rejects.toThrow("did not return a draft id");
  });

  it("createDraft replies to the sender on the message's thread", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = gmailMessage("m1", { subject: "Quote" });
    replies.GMAIL_CREATE_EMAIL_DRAFT = { id: "r-2" };
    expect(await provider().createDraft("m1", "Thanks")).toEqual({ draftId: "r-2", inverse: { op: "delete_draft", draftId: "r-2" } });
    expect(callsTo("GMAIL_CREATE_EMAIL_DRAFT")[0]!.args).toEqual({ recipient_email: "dana@acme.test", body: "Thanks", is_html: false, include_signature: false, thread_id: "th1" });
  });

  it("getDraft returns null for a draft that is gone and rethrows anything else", async () => {
    replies.GMAIL_GET_DRAFT = () => { throw new Error("404 Requested entity was not found"); };
    expect(await provider().getDraft("r-gone")).toBeNull();
    replies.GMAIL_GET_DRAFT = () => { throw new Error("Rate limit exceeded"); };
    await expect(provider().getDraft("r-1")).rejects.toThrow("Rate limit");
  });

  it("deleteDraft treats an already-deleted draft as done", async () => {
    await provider().deleteDraft("r-1");
    expect(calls[0]).toEqual({ tool: "GMAIL_DELETE_DRAFT", args: { draft_id: "r-1" } });
    replies.GMAIL_DELETE_DRAFT = () => { throw new Error("Requested entity was not found."); };
    await expect(provider().deleteDraft("r-gone")).resolves.toBeUndefined();
    replies.GMAIL_DELETE_DRAFT = () => { throw new Error("Backend error"); };
    await expect(provider().deleteDraft("r-1")).rejects.toThrow("Backend error");
  });

  it("sendDraft sends by draft id only: no recipient, subject or body is passed", async () => {
    replies.GMAIL_SEND_DRAFT = { id: "sent-1" };
    expect(await provider().sendDraft("r-1")).toEqual({ messageId: "sent-1" });
    expect(calls).toEqual([{ tool: "GMAIL_SEND_DRAFT", args: { draft_id: "r-1" } }]);
    replies.GMAIL_SEND_DRAFT = () => { throw new Error("Requested entity was not found."); };
    await expect(provider().sendDraft("r-gone")).rejects.toBeInstanceOf(DraftNotFound);
    replies.GMAIL_SEND_DRAFT = () => { throw new Error("Daily sending quota exceeded"); };
    await expect(provider().sendDraft("r-1")).rejects.toThrow("quota");
  });
});
