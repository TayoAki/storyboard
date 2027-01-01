import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentTooLarge, ChangesTooOld, ComposioGmailProvider, DraftNotFound } from "../src";
import { changesInRecord } from "../src/composio-changes";
import { attachmentsOf, isFileHost } from "../src/composio-files";

/**
 * History and attachments through Composio. NOT run against a live project:
 * `fetch` is stubbed. The tests hold the requests against the published tool
 * reference and the parsing against Gmail's documented shapes.
 */
type Call = { tool: string; args: Record<string, any> };
let calls: Call[];
let other: { url: string; init: any }[];
let replies: Record<string, any>;
const provider = () => new ComposioGmailProvider({ apiKey: "k", userId: "u", connectedAccountId: "ca", ownerEmail: "me@x.test" });
const callsTo = (tool: string) => calls.filter((call) => call.tool === tool).map((call) => call.args);
const LABELS = { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_7", name: "Receipts", type: "user" }] };

beforeEach(() => {
  calls = [];
  other = [];
  replies = { GMAIL_LIST_LABELS: LABELS };
  let uploads = 0;
  vi.stubGlobal("fetch", async (url: string, init: any = {}) => {
    const tool = String(url).split("/tools/execute/")[1];
    if (!tool) {
      other.push({ url: String(url), init });
      if (String(url).endsWith("/files/upload/request")) return Response.json({ id: "r", key: `key-${++uploads}`, new_presigned_url: `https://storage.composio.dev/put/${uploads}`, metadata: { storage_backend: "s3" } });
      return new Response(init.method === "PUT" ? "" : "file content");
    }
    const { arguments: args } = JSON.parse(init.body);
    calls.push({ tool, args });
    try {
      const reply = replies[tool];
      return Response.json({ successful: true, data: typeof reply === "function" ? reply(args) : (reply ?? {}) });
    } catch (error) {
      return Response.json({ successful: false, error: (error as Error).message });
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

const m = (id: string) => ({ id, threadId: `t_${id}` });
const name = (id: string) => ({ Label_7: "Receipts" })[id] ?? null;

describe("composio: history", () => {
  it("starts from the profile's historyId", async () => {
    replies.GMAIL_GET_PROFILE = { emailAddress: "me@x.test", historyId: "9007199254740995" };
    expect(await provider().changePosition()).toBe("9007199254740995");
    replies.GMAIL_GET_PROFILE = {};
    await expect(provider().changePosition()).rejects.toThrow("history");
  });

  it("follows every page and ends at the mailbox's own position", async () => {
    replies.GMAIL_LIST_HISTORY = (args: any) =>
      args.page_token
        ? { history: [{ id: "120", labelsRemoved: [{ message: m("b"), labelIds: ["INBOX"] }] }], historyId: "150" }
        : { history: [{ id: "110", labelsAdded: [{ message: m("a"), labelIds: ["Label_7"] }] }], historyId: "150", nextPageToken: "p2" };
    const page = await provider().listChanges({ since: "100" });
    expect(page).toEqual({
      changes: [{ position: "110", messageId: "a", threadId: "t_a", op: "add_label", label: "Receipts" }, { position: "120", messageId: "b", threadId: "t_b", op: "archive" }],
      position: "150", more: false, reads: [],
    });
    expect(callsTo("GMAIL_LIST_HISTORY")).toEqual([{ start_history_id: "100", max_results: 500 }, { start_history_id: "100", max_results: 500, page_token: "p2" }]);
  });

  it("stops at the last record read when there are too many pages, and never goes back", async () => {
    let id = 200;
    replies.GMAIL_LIST_HISTORY = () => ({ history: [{ id: String(++id) }], historyId: "999", nextPageToken: "again" });
    expect(await provider().listChanges({ since: "100" })).toMatchObject({ position: "210", more: true });
    replies.GMAIL_LIST_HISTORY = { historyId: "50" };
    expect(await provider().listChanges({ since: "100" })).toEqual({ changes: [], position: "100", reads: [], more: false });
  });

  it("says which emails were read or made unread", async () => {
    const at = (id: string) => ({ id, threadId: `t_${id}`, labelIds: ["INBOX"] });
    replies.GMAIL_LIST_HISTORY = { history: [{ id: "110", labelsRemoved: [{ message: at("a"), labelIds: ["UNREAD"] }] }, { id: "111", labelsAdded: [{ message: at("b"), labelIds: ["UNREAD"] }] }], historyId: "120" };
    const page = await provider().listChanges({ since: "100" });
    expect(page.reads).toEqual([{ messageId: "a", read: true }, { messageId: "b", read: false }]);
  });

  it("an expired position is 'too old'; any other failure is passed on", async () => {
    replies.GMAIL_LIST_HISTORY = () => { throw new Error("Requested entity was not found (404)"); };
    await expect(provider().listChanges({ since: "1" })).rejects.toBeInstanceOf(ChangesTooOld);
    replies.GMAIL_LIST_HISTORY = () => { throw new Error("Rate limit exceeded"); };
    await expect(provider().listChanges({ since: "1" })).rejects.toThrow("Rate limit");
  });

  it("reads one record the way a person would describe it", () => {
    const ops = (record: object) => changesInRecord({ id: "5", ...record }, name).map((change) => change.op);
    expect(ops({ labelsAdded: [{ message: m("a"), labelIds: ["SPAM"] }], labelsRemoved: [{ message: m("a"), labelIds: ["INBOX"] }] })).toEqual(["mark_spam"]);
    expect(ops({ labelsAdded: [{ message: m("a"), labelIds: ["INBOX"] }], labelsRemoved: [{ message: m("a"), labelIds: ["SPAM"] }] })).toEqual(["unmark_spam"]);
    // Deleting is not archiving.
    expect(ops({ labelsAdded: [{ message: m("a"), labelIds: ["TRASH"] }], labelsRemoved: [{ message: m("a"), labelIds: ["INBOX"] }] })).toEqual([]);
    // Labels a new message arrives with (a Gmail filter's) are not a change the user made to it.
    expect(ops({ messagesAdded: [{ message: m("a") }], labelsAdded: [{ message: m("a"), labelIds: ["Label_7"] }] })).toEqual([]);
    expect(ops({ labelsAdded: [{ message: m("a"), labelIds: ["UNREAD", "STARRED", "Label_deleted"] }] })).toEqual([]);
    expect(changesInRecord({ labelsAdded: [{ message: m("a"), labelIds: ["Label_7"] }] }, name)).toEqual([]);
  });
});

const MESSAGE = {
  id: "m1", threadId: "th",
  payload: {
    mimeType: "multipart/mixed", headers: [],
    parts: [
      { mimeType: "text/plain", body: { data: Buffer.from("Hi").toString("base64url") } },
      { mimeType: "application/pdf", filename: "quote.pdf", body: { attachmentId: "changes-every-time", size: 12 } },
      { mimeType: "image/png", filename: "logo\u202e.png", body: { attachmentId: "second", size: 900 } },
    ],
  },
};

describe("composio: attachments", () => {
  it("lists names, types and sizes, from the payload or from attachmentList, and leaves 'not reported' open", () => {
    expect(attachmentsOf(MESSAGE)).toEqual([{ id: "part-0", name: "quote.pdf", type: "application/pdf", size: 12 }, { id: "part-1", name: "logo.png", type: "image/png", size: 900 }]);
    expect(attachmentsOf({ attachmentList: [{ attachmentId: "x", filename: "a.txt", mimeType: "text/plain" }] })).toEqual([{ id: "part-0", name: "a.txt", type: "text/plain", size: 0 }]);
    expect(attachmentsOf({ labelIds: ["INBOX"] })).toBeUndefined();
    expect(attachmentsOf({ payload: { mimeType: "text/plain" } })).toEqual([]);
  });

  it("reads one with the id Gmail gives at that moment, and fetches the link without the API key", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = MESSAGE;
    replies.GMAIL_GET_ATTACHMENT = { file: { s3url: "https://files.composio.dev/x", name: "quote.pdf" } };
    const file = await provider().readAttachment("m1", "part-0", 1000);
    expect(file).toMatchObject({ name: "quote.pdf", size: 12 });
    expect(file.content.toString()).toBe("file content");
    expect(callsTo("GMAIL_GET_ATTACHMENT")).toEqual([{ message_id: "m1", attachment_id: "changes-every-time", file_name: "quote.pdf" }]);
    expect(other[0]!.init.headers).toBeUndefined();
  });

  it("does not follow a link to an unknown host, and stops at the size limit", async () => {
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = MESSAGE;
    replies.GMAIL_GET_ATTACHMENT = { file: { s3url: "http://169.254.169.254/latest" } };
    await expect(provider().readAttachment("m1", "part-0", 1000)).rejects.toThrow("unknown host");
    expect(other).toEqual([]);
    await expect(provider().readAttachment("m1", "part-1", 899)).rejects.toBeInstanceOf(AttachmentTooLarge);
    replies.GMAIL_GET_ATTACHMENT = { file: { s3url: "https://files.composio.dev/x" } };
    await expect(provider().readAttachment("m1", "part-0", 12).then((file) => file.size)).resolves.toBe(12);
    replies.GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID = { ...MESSAGE, payload: { ...MESSAGE.payload, parts: [{ filename: "lies.pdf", body: { attachmentId: "z", size: 1 } }] } };
    await expect(provider().readAttachment("m1", "part-0", 5)).rejects.toBeInstanceOf(AttachmentTooLarge);
    for (const url of ["https://composio.dev.evil.test/x", "https://evilcomposio.dev/x", "http://a.composio.dev/x", "https://u:p@a.composio.dev/", "file:///etc/passwd", "x"]) expect(isFileHost(url), url).toBe(false);
  });

  it("puts files on a draft by handing over the whole list, keeping what stays", async () => {
    let onDraft = MESSAGE.payload.parts;
    replies.GMAIL_GET_DRAFT = () => ({ id: "r-1", message: { ...MESSAGE, payload: { ...MESSAGE.payload, parts: onDraft } } });
    replies.GMAIL_GET_ATTACHMENT = { file: { s3url: "https://files.composio.dev/x" } };
    replies.GMAIL_UPDATE_DRAFT = (args: any) => {
      onDraft = args.attachment.map((ref: any) => ({ mimeType: ref.mimetype, filename: ref.name, body: { attachmentId: ref.s3key, size: ref.name === "new.txt" ? 3 : 12 } }));
      return {};
    };
    const input = { keep: [{ id: "part-0", name: "quote.pdf", size: 12 }], add: [{ id: "u1", name: "new.txt", type: "text/plain", content: Buffer.from("new") }] };
    expect((await provider().setDraftFiles("r-1", input)).map((file) => file.name)).toEqual(["quote.pdf", "new.txt"]);
    expect(callsTo("GMAIL_UPDATE_DRAFT")).toEqual([{ draft_id: "r-1", attachment: [{ name: "quote.pdf", mimetype: "application/pdf", s3key: "key-1" }, { name: "new.txt", mimetype: "text/plain", s3key: "key-2" }] }]);
    expect(JSON.parse(other.find((entry) => entry.url.endsWith("/files/upload/request"))!.init.body)).toMatchObject({ toolkit_slug: "gmail", tool_slug: "GMAIL_UPDATE_DRAFT", filename: "quote.pdf", mimetype: "application/pdf" });
    expect(other.filter((entry) => entry.init.method === "PUT").every((entry) => !("x-api-key" in entry.init.headers))).toBe(true);
    // A retry after a lost answer ends with the same two files, not three.
    expect(await provider().setDraftFiles("r-1", input)).toHaveLength(2);
  });

  it("says so when Gmail kept a file it was asked to take off, and when the draft is gone", async () => {
    replies.GMAIL_GET_DRAFT = { id: "r-1", message: MESSAGE };
    await expect(provider().setDraftFiles("r-1", { keep: [], add: [] })).rejects.toThrow("did not change");
    replies.GMAIL_GET_DRAFT = () => { throw new Error("404 not found"); };
    await expect(provider().setDraftFiles("r-1", { keep: "all", add: [] })).rejects.toBeInstanceOf(DraftNotFound);
  });
});
