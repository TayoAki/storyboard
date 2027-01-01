import { createLabRun, createSandboxStore, setupSteps, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { labelColor } from "@/components/mail/label-color";
import { currentTab, inboxTabs } from "@/components/mail/TabBar";
import { actionChip } from "@/components/rules/action-chips";
import { firstName } from "@/lib/first-name";
import { ACCOUNT, OTHER, OWNER, reset, setupDb } from "./helpers";

describe("small words and colours", () => {
  it("greets by first name, never by address", () => {
    expect([{ name: " Dana Lee " }, { name: "dana@x.test" }, { name: "" }, { name: null }, null].map(firstName)).toEqual(["Dana", null, null, null, null]);
  });
  it("gives a label one colour, whatever its case, from the app's own", () => {
    expect(labelColor("Receipts")).toBe(labelColor("receipts"));
    expect(new Set(["Receipts", "Needs reply", "Newsletter", "Travel", "Team"].map(labelColor)).size).toBeGreaterThan(2);
    expect(labelColor("")).toMatch(/^var\(--[a-z0-9-]+\)$/);
  });
  it("names an action in a word or two", () => {
    const chip = (action: unknown) => actionChip(action as Parameters<typeof actionChip>[0]);
    expect([chip({ type: "label", params: { label: "Receipts" } }), chip({ type: "label", params: { label: "{{kind}}" } }), chip({ type: "archive" }), chip({ type: "forward", params: { to: "b@x.test" } })]).toEqual(["Label: Receipts", "Label, chosen by the AI", "Archive", "Forward to b@x.test"]);
  });
  it("lists the inbox tabs, keeps the search, and has none outside the inbox", () => {
    const tabs = [{ id: "tab_1", name: "Customers" }];
    expect(inboxTabs(tabs, { view: "inbox", q: "plan" }).map(({ name, target }) => [name, target.q, currentTab(target)])).toEqual([["All", "plan", "all"], ["Unread", "plan", "unread"], ["Customers", "plan", "tab_1"], ["Other", "plan", "other"]]);
    expect(inboxTabs([], { view: "inbox" }).map((tab) => tab.name)).toEqual(["All", "Unread"]);
    expect(inboxTabs(tabs, { view: "sent" })).toEqual([]);
  });
});

describe("the setup checklist", () => {
  let db: Db;
  beforeAll(async () => { db = await setupDb(); });
  beforeEach(() => reset(db));
  afterAll(() => db.close());
  it("ticks a step once it was done, for this mailbox only", async () => {
    expect(await setupSteps(db, ACCOUNT)).toEqual({ rules: false, voice: false, test: false, unsubscribe: false });
    await createSandboxStore(db, ACCOUNT).insert({ id: "m1", threadId: "t1", kind: "inbound", fromName: null, fromEmail: "a@x.test", toEmail: OWNER, subject: "Hi", body: "x", labels: [], archived: false, isRead: false, starred: false, authPass: true, createdAt: new Date() });
    const run = await createLabRun(db, ACCOUNT, { kind: "message", messageId: "m1" });
    if ("error" in run) throw new Error(run.error);
    expect((await setupSteps(db, ACCOUNT)).test).toBe(false);
    await db.query("update lab_runs set status = 'done' where id = $1", [run.id]);
    expect(await setupSteps(db, ACCOUNT)).toMatchObject({ rules: false, test: true });
    expect((await setupSteps(db, OTHER)).test).toBe(false);
  });
});
