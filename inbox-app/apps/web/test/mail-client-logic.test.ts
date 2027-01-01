import { dateSection } from "@/components/mail/ThreadRowView";
import { describe, expect, it } from "vitest";
import { withSignature } from "@/components/compose/signature";
import { mergeBoxes, type Box } from "@/components/mail/merge";
import { draftOf, readDraft } from "@/components/mail/search-draft";
import { changedKeys, keyFromPress, keyProblems, resolveKeys, SHORTCUTS } from "@/components/mail/shortcuts";
import { filtersFromParams, filtersKey, listTitle, mailHref, type ThreadRow } from "@/components/mail/types";

const row = (threadId: string, minute: number): ThreadRow => ({ threadId, participants: [], subject: threadId, snippet: "", latestAt: `2026-05-01T10:${String(minute).padStart(2, "0")}:00.000Z`, messageCount: 1, unread: false, starred: false, labels: [], hasDraft: false, acted: null });
const box = (id: string, rows: ThreadRow[], cursor: string | null = null, error: string | null = null): Box => ({ id, email: `${id}@x.test`, label: null, rows, cursor, error });

describe("all mailboxes in one list", () => {
  it("orders by time and says which mailbox each came from, also when two mailboxes use the same id", () => {
    const { rows, next } = mergeBoxes([box("a", [row("t1", 9), row("t2", 3)]), box("b", [row("t1", 5)])]);
    expect(rows.map((entry) => `${entry.box}:${entry.threadId}`)).toEqual(["a:t1", "b:t1", "a:t2"]);
    expect(next).toEqual([]);
  });
  it("holds back what an unread part of another mailbox could still come before", () => {
    const merged = mergeBoxes([box("a", [row("a1", 50), row("a2", 40)], "more"), box("b", [row("b1", 45), row("b2", 10)], "more")]);
    expect(merged.rows.map((entry) => entry.threadId)).toEqual(["a1", "b1", "a2"]);
    expect(merged).toMatchObject({ held: 1, next: ["a"] });
  });
  it("does not wait for a mailbox that cannot be read", () => {
    expect(mergeBoxes([box("a", [row("a1", 1)]), box("b", [], null, "gone")]).rows).toHaveLength(1);
  });
  it("walks through every row once, in order, page by page", () => {
    const source: Record<string, ThreadRow[]> = { a: [59, 41, 40, 7, 2].map((m) => row(`a${m}`, m)), b: [58, 57, 56, 55, 1].map((m) => row(`b${m}`, m)), c: [] };
    let boxes = Object.entries(source).map(([id, rows]) => box(id, rows.slice(0, 2), rows.length > 2 ? "2" : null));
    for (let turn = 0; turn < 10; turn++) {
      const { next } = mergeBoxes(boxes);
      if (next.length === 0) break;
      boxes = boxes.map((entry) => { const end = entry.rows.length + 2; return next.includes(entry.id) ? { ...entry, rows: source[entry.id]!.slice(0, end), cursor: end < source[entry.id]!.length ? String(end) : null } : entry; });
    }
    expect(mergeBoxes(boxes).rows.map((entry) => entry.threadId)).toEqual(["a59", "b58", "b57", "b56", "b55", "a41", "a40", "a7", "a2", "b1"]);
  });
});

describe("shortcuts", () => {
  it("have no clash to begin with, and the usual keys are all usable", () => {
    expect(keyProblems({})).toEqual({});
    expect(keyProblems(Object.fromEntries(SHORTCUTS.map((entry) => [entry.id, entry.key])))).toEqual({});
  });
  it("say which key is taken, on the shortcut that was changed", () => {
    expect(keyProblems({ archive: "s" })).toEqual({ archive: expect.stringContaining("Star") });
    expect(keyProblems({ archive: "s", star: "e" })).toEqual({});
  });
  it("refuse keys that belong to the browser, and names that do not exist", () => {
    expect(Object.keys(keyProblems({ archive: "Escape", star: "mod+w", nothing: "q" })).sort()).toEqual(["archive", "nothing", "star"]);
    expect(resolveKeys({ archive: "Escape" }).archive).toBe("e");
  });
  it("read a key press, and keep only what differs", () => {
    const press = (key: string, more = {}) => keyFromPress({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...more });
    expect([press("E"), press("E", { shiftKey: true }), press("?", { shiftKey: true }), press("w", { ctrlKey: true }), press("ArrowUp"), press("é")]).toEqual(["e", "shift+e", "?", null, null, null]);
    expect(changedKeys({ archive: "e", star: "h", nothing: "q" })).toEqual({ star: "h" });
  });
});

describe("signatures in the text", () => {
  const quoted = "\n\nOn Fri, 1 May 2026, Dana wrote:\n> Hello\n> -- \n> Dana";
  it("go under what was written and above the original", () => {
    expect(withSignature(`Yes.${quoted}`, "Robin")).toBe(`Yes.\n\n-- \nRobin${quoted}`);
  });
  it("are replaced and removed without touching the rest", () => {
    const signed = withSignature(`Yes.${quoted}`, "Robin");
    expect(withSignature(signed, "Robin\nOffice")).toBe(`Yes.\n\n-- \nRobin\nOffice${quoted}`);
    expect(withSignature(signed, null)).toBe(`Yes.${quoted}`);
    expect(withSignature("Hello", null)).toBe("Hello");
  });
  it("leave a line to write on in a new email", () => {
    expect(withSignature("", "Robin").startsWith("\n")).toBe(true);
  });
});

describe("addresses and forms", () => {
  it("keep the inbox tab in the address, and only for the inbox", () => {
    const filters = filtersFromParams(new URLSearchParams("tab=tab_1&unread=1"));
    expect(filters.tab).toBe("tab_1");
    expect(mailHref(filters)).toBe("/mail?unread=1&tab=tab_1");
    expect(filtersKey(filters)).not.toBe(filtersKey({ ...filters, tab: undefined }));
    expect(filtersFromParams(new URLSearchParams("tab=tab_1&view=sent")).tab).toBeUndefined();
    expect(filtersFromParams(new URLSearchParams("tab=<b>")).tab).toBeUndefined();
  });
  it("keep a category of senders, but not together with a label or a tab", () => {
    const filters = filtersFromParams(new URLSearchParams("view=all&category=cat_1&q=plans"));
    expect(filters).toMatchObject({ view: "all", category: "cat_1", q: "plans" });
    expect(mailHref(filters, "t1")).toBe("/mail?view=all&category=cat_1&q=plans&thread=t1");
    expect(filtersKey(filters)).not.toBe(filtersKey({ ...filters, category: "cat_2" }));
    expect(filtersFromParams(new URLSearchParams("category=cat_1&tab=tab_1")).tab).toBeUndefined();
    expect(filtersFromParams(new URLSearchParams("category=cat_1&label=News")).category).toBeUndefined();
    expect(filtersFromParams(new URLSearchParams("category=<b>")).category).toBeUndefined();
    expect(listTitle(filters, [{ id: "cat_1", name: "Customers" }])).toBe("Customers");
  });
  it("turn a form into a search and say what is wrong by field", () => {
    const fields = { from: ["dana"], minMb: 2, files: true as const, view: "inbox" as const };
    expect(readDraft(draftOf(fields))).toEqual({ fields, errors: null });
    expect(readDraft({ ...draftOf({}), after: "2026-05-02", before: "2026-05-01", minMb: "-1" }).errors).toEqual({ before: expect.any(String), minMb: expect.any(String) });
  });
});

describe("date headings in the list", () => {
  it("groups by the day where the person is", () => {
    const now = new Date("2026-03-15T10:00:00Z");
    const on = (iso: string, zone = "UTC") => dateSection(iso, now, zone);
    expect(on("2026-03-15T00:01:00Z")).toBe("Today");
    expect(on("2026-03-15T00:01:00Z", "America/New_York")).toBe("Yesterday");
    expect(on("2026-03-09T12:00:00Z")).toBe("Last 7 days");
    expect(on("2026-03-02T12:00:00Z")).toBe("Earlier this month");
    expect(on("2026-02-20T12:00:00Z")).toBe("February");
    expect(on("2025-12-20T12:00:00Z")).toBe("December 2025");
    expect(on("2026-03-16T12:00:00Z")).toBe("Today");
  });
});
