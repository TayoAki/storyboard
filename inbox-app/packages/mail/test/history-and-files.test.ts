import { beforeEach, describe, expect, it } from "vitest";
import { AttachmentNotFound, AttachmentTooLarge, ChangesTooOld, comparePositions, detailsOnly, DraftNotFound, MemorySandboxStore, SandboxMailProvider, type SandboxMessage } from "../src";

let store: MemorySandboxStore;
let provider: SandboxMailProvider;
const put = (id: string, extra: Partial<SandboxMessage> = {}) =>
  store.insert({
    id, threadId: `t_${id}`, kind: "inbound", fromName: null, fromEmail: "dana@acme.test", toEmail: "me@x.test", subject: "S", body: "B", labels: [], archived: false, isRead: false, starred: false, authPass: true,
    createdAt: new Date(), ...extra,
  });
beforeEach(() => {
  store = new MemorySandboxStore();
  provider = new SandboxMailProvider(store, "me@x.test");
});
const pdf = (id: string, text = "data") => ({ id, name: `${id}.pdf`, type: "application/pdf", content: Buffer.from(text) });

describe("sandbox history", () => {
  it("reports label, archive and spam changes in order, and nothing else", async () => {
    await put("a");
    const start = await provider.changePosition();
    await provider.addLabel("a", "Receipts");
    await provider.markRead("a");
    await provider.star("a");
    await provider.archive("a");
    await provider.archive("a"); // changes nothing
    await provider.markSpam("a");
    await provider.unmarkSpam("a");
    await provider.unarchive("a");
    await provider.removeLabel("a", "Receipts");
    const page = await provider.listChanges({ since: start });
    expect(page.changes.map((change) => [change.op, change.label])).toEqual([["add_label", "Receipts"], ["archive", undefined], ["mark_spam", undefined], ["unmark_spam", undefined], ["unarchive", undefined], ["remove_label", "Receipts"]]);
    expect(page.changes[0]).toMatchObject({ messageId: "a", threadId: "t_a" });
    expect(page).toMatchObject({ more: false, position: await provider.changePosition() });
    expect(await provider.listChanges({ since: page.position })).toEqual({ changes: [], position: page.position, more: false });
  });

  it("pages without losing or repeating anything", async () => {
    await put("a");
    for (let i = 0; i < 7; i++) await provider.addLabel("a", `L${i}`);
    const seen: string[] = [];
    let since = "0";
    for (let more = true; more; ) {
      const page = await provider.listChanges({ since, limit: 3 });
      seen.push(...page.changes.map((change) => change.label!));
      ({ position: since, more } = page);
    }
    expect(seen).toEqual(["L0", "L1", "L2", "L3", "L4", "L5", "L6"]);
  });

  it("says so when the history no longer reaches back, and for a position it never gave out", async () => {
    await put("a");
    for (let i = 0; i < 5; i++) await provider.addLabel("a", `L${i}`);
    store.forgetHistory(2);
    await expect(provider.listChanges({ since: "1" })).rejects.toBeInstanceOf(ChangesTooOld);
    expect((await provider.listChanges({ since: "3" })).changes.map((change) => change.label)).toEqual(["L3", "L4"]);
    await expect(provider.listChanges({ since: "99" })).rejects.toBeInstanceOf(ChangesTooOld);
    await expect(provider.listChanges({ since: "x; drop" })).rejects.toBeInstanceOf(ChangesTooOld);
  });

  it("compares positions larger than a JavaScript number can hold", () => {
    expect(comparePositions("9007199254740993", "9007199254740992")).toBe(1);
    expect(comparePositions("9", "10")).toBe(-1);
  });
});

describe("sandbox attachments", () => {
  it("lists them without content, reads one, and refuses unknown and oversized ones", async () => {
    await put("a");
    store.attach("a", [{ id: "f1", name: "../\u202Eevil.pdf", type: "TEXT/HTML", content: Buffer.from("hello") }]);
    const message = await provider.getMessage("a");
    expect(message.attachments).toEqual([{ id: "f1", name: "evil.pdf", type: "text/html", size: 5 }]);
    expect((await provider.readAttachment("a", "f1", 100)).content.toString()).toBe("hello");
    await expect(provider.readAttachment("a", "f1", 4)).rejects.toBeInstanceOf(AttachmentTooLarge);
    await expect(provider.readAttachment("a", "nope", 100)).rejects.toBeInstanceOf(AttachmentNotFound);
    await expect(provider.readAttachment("nope", "f1", 100)).rejects.toBeInstanceOf(AttachmentNotFound);
  });
  it("a message without any says so with an empty list", async () => {
    await put("a");
    expect((await provider.getMessage("a")).attachments).toEqual([]);
  });

  it("sets a draft's files: repeating it changes nothing, saving the text keeps them, and they are sent with it", async () => {
    const { draftId } = await provider.saveDraft({ to: ["dana@acme.test"], subject: "Hi", body: "One" });
    await provider.setDraftFiles(draftId, { keep: "all", add: [pdf("one"), pdf("two")] });
    expect((await provider.setDraftFiles(draftId, { keep: "all", add: [pdf("one"), pdf("two")] })).map((file) => file.id)).toEqual(["one", "two"]);
    await provider.saveDraft({ draftId, to: ["dana@acme.test"], subject: "Hi", body: "Two" });
    const kept = await provider.setDraftFiles(draftId, { keep: [{ id: "two", name: "two.pdf", size: 4 }], add: [pdf("three")] });
    expect(kept.map((file) => file.name)).toEqual(["two.pdf", "three.pdf"]);
    expect(await provider.getDraft(draftId)).toMatchObject({ body: "Two", attachments: [{ id: "two" }, { id: "three" }] });
    const { messageId } = await provider.sendDraft(draftId);
    expect((await provider.getMessage(messageId)).attachments).toHaveLength(2);
    await expect(provider.setDraftFiles(draftId, { keep: [], add: [] })).rejects.toBeInstanceOf(DraftNotFound);
  });

  it("the narrowed reader can read files and history, and nothing else", () => {
    expect(Object.keys(detailsOnly(provider)).sort()).toEqual(["changePosition", "listChanges", "listSendAs", "readAttachment", "readHtml"]);
  });
});
