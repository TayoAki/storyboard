import { describe, expect, it } from "vitest";
import { addRows, applyToRow, applyToThread, byNewest, describeChange, leavesGap, mergeFirstPage, threadState, withPending } from "@/components/mail/list-state";
import { safeReturnTo } from "@/components/compose/prefill";
import { COMPOSE, filtersFromParams, filtersKey, listUrl, mailHref, senderNames, threadHref, type MailFilters, type ThreadData, type ThreadRow } from "@/components/mail/types";

const row = (id: string, minute: number, extra: Partial<ThreadRow> = {}): ThreadRow => ({
  threadId: id, participants: [{ email: `${id}@x.test` }], subject: `Subject ${id}`, snippet: "", latestAt: new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString(),
  messageCount: 1, unread: false, starred: false, labels: [], hasDraft: false, acted: null, ...extra,
});
const ids = (rows: ThreadRow[]) => rows.map((entry) => entry.threadId).join(",");
const INBOX: MailFilters = { view: "inbox" };

describe("address and filters", () => {
  it("reads filters from the address and falls back to the inbox", () => {
    expect(filtersFromParams(new URLSearchParams("view=sent&q=%20invoice%20&unread=1&label=Work"))).toEqual({ view: "sent", label: "Work", q: "invoice", unread: true });
    expect(filtersFromParams(new URLSearchParams("view=<script>&unread=yes"))).toEqual({ view: "inbox", label: undefined, q: undefined, unread: undefined });
  });

  it("writes them back, and round-trips", () => {
    expect(mailHref(INBOX)).toBe("/mail");
    expect(mailHref({ view: "all", label: "Work & play", q: "a b", unread: true }, "t/1")).toBe("/mail?view=all&label=Work+%26+play&q=a+b&unread=1&thread=t%2F1");
    const filters: MailFilters = { view: "archived", label: "A&B", q: "x=y", unread: true };
    expect(filtersKey(filtersFromParams(new URL(mailHref(filters), "http://x").searchParams))).toBe(filtersKey(filters));
    expect(listUrl({ view: "inbox", q: "hi" }, "cur sor", 100)).toBe("/api/mail/threads?q=hi&view=inbox&limit=100&cursor=cur+sor");
  });

  it("sends the writing screen the message, and an address it will come back to", () => {
    const here = mailHref({ view: "sent", q: "a&b=c d", label: "R&D" }, "t/1?x#y");
    for (const back of [here, "/mail", threadHref("t/1?x#y %")]) {
      const url = new URL(COMPOSE.replyAll("m&1", back), "http://x");
      expect([url.pathname, [...url.searchParams.keys()], url.searchParams.get("replyAll")]).toEqual(["/mail/compose", ["replyAll", "returnTo"], "m&1"]);
      expect(url.searchParams.get("returnTo")).toBe(back);
      expect(safeReturnTo(url.searchParams.get("returnTo"))).toBe(back);
    }
    expect(COMPOSE.fresh("/mail")).toBe("/mail/compose?returnTo=%2Fmail");
    expect(COMPOSE.draft("d 1", "/mail")).toBe("/mail/compose?draft=d+1&returnTo=%2Fmail");
  });

  it("names senders briefly", () => {
    expect(senderNames([])).toBe("(no one else)");
    expect(senderNames([{ name: "Dana Whitfield", email: "d@x.test" }])).toBe("Dana Whitfield");
    expect(senderNames([{ name: "Dana Whitfield", email: "d@x.test" }, { email: "sam@x.test" }, { email: "z@x.test" }])).toBe("Dana, sam +1");
  });
});

describe("applyToRow", () => {
  it("removes a row only when the change takes it out of the list being shown", () => {
    const base = row("a", 1, { starred: true, labels: ["Work"], unread: true });
    expect(applyToRow(base, { op: "archive" }, INBOX)).toBeNull();
    expect(applyToRow(base, { op: "archive" }, { view: "all" })).toBe(base);
    expect(applyToRow(base, { op: "unarchive" }, { view: "archived" })).toBeNull();
    expect(applyToRow(base, { op: "trash" }, { view: "all" })).toBeNull();
    expect(applyToRow(base, { op: "untrash" }, { view: "trash" })).toBeNull();
    expect(applyToRow(base, { op: "unstar" }, { view: "starred" })).toBeNull();
    expect(applyToRow(base, { op: "unstar" }, INBOX)?.starred).toBe(false);
    expect(applyToRow(base, { op: "remove_label", label: "Work" }, { view: "all", label: "Work" })).toBeNull();
    expect(applyToRow(base, { op: "remove_label", label: "Work" }, INBOX)?.labels).toEqual([]);
    expect(applyToRow(base, { op: "add_label", label: "Alpha" }, INBOX)?.labels).toEqual(["Alpha", "Work"]);
    expect(applyToRow(base, { op: "mark_read" }, { view: "inbox", unread: true })?.unread).toBe(false);
  });

  it("keeps changes that are still on their way applied over what the server says", () => {
    const pending = new Map([["a", [{ op: "star" as const }, { op: "mark_read" as const }]], ["b", [{ op: "archive" as const }]]]);
    expect(withPending(row("a", 1, { unread: true }), pending, INBOX)).toMatchObject({ starred: true, unread: false });
    expect(withPending(row("b", 2), pending, INBOX)).toBeNull();
    expect(withPending(row("c", 3), pending, INBOX)).toEqual(row("c", 3));
  });
});

describe("mergeFirstPage", () => {
  const current = [row("e", 50), row("d", 40), row("c", 30), row("b", 20), row("a", 10)];

  it("orders newest first with the id breaking ties", () => {
    expect(ids([row("b", 1), row("a", 1), row("c", 2)].sort(byNewest))).toBe("c,a,b");
  });

  it("adds new mail on top and updates rows in place", () => {
    const page = { threads: [row("f", 55), row("e", 50, { unread: true }), row("d", 40)], nextCursor: "next" };
    const merged = mergeFirstPage(current, page);
    expect(ids(merged.rows)).toBe("f,e,d,c,b,a");
    expect(merged.rows[1]!.unread).toBe(true);
    expect(merged.incoming).toEqual([]);
  });

  it("removes a row the page's range no longer has, but not rows beyond the page", () => {
    const page = { threads: [row("e", 50), row("c", 30)], nextCursor: "next" };
    expect(ids(mergeFirstPage(current, page).rows)).toBe("e,c,b,a");
    expect(ids(mergeFirstPage(current, { threads: [row("e", 50)], nextCursor: null }).rows)).toBe("e");
  });

  it("keeps the open conversation even when it has left the list", () => {
    const page = { threads: [row("e", 50), row("c", 30)], nextCursor: "next" };
    expect(ids(mergeFirstPage(current, page, { keep: new Set(["d"]) }).rows)).toBe("e,d,c,b,a");
  });

  it("while the list is scrolled, holds back anything that would land above the top row", () => {
    const page = { threads: [row("g", 59), row("b", 58, { messageCount: 2 }), row("e", 50, { starred: true }), row("d", 40)], nextCursor: "next" };
    const merged = mergeFirstPage(current, page, { hold: true });
    // The list keeps its order: "b" got new mail but stays where it was, with its old content.
    expect(ids(merged.rows)).toBe("e,d,c,b,a");
    expect(merged.rows[0]!.starred).toBe(true);
    expect(merged.rows[3]!.messageCount).toBe(1);
    expect(ids(merged.incoming)).toBe("b,g");
    expect(ids(addRows(merged.rows, merged.incoming))).toBe("g,b,e,d,c,a");
  });

  it("notices when so much mail arrived that the first page no longer meets the list", () => {
    expect(leavesGap(current, { threads: [row("z", 59), row("y", 58)], nextCursor: "next" })).toBe(true);
    expect(leavesGap(current, { threads: [row("z", 59), row("e", 50)], nextCursor: "next" })).toBe(false);
    expect(leavesGap(current, { threads: [row("z", 59), row("y", 45)], nextCursor: "next" })).toBe(false);
    expect(leavesGap(current, { threads: [row("z", 59)], nextCursor: null })).toBe(false);
    expect(leavesGap([], { threads: [row("z", 59)], nextCursor: "next" })).toBe(false);
  });

  it("fills an empty list", () => {
    expect(ids(mergeFirstPage([], { threads: [row("a", 1), row("b", 2)], nextCursor: null }, { hold: true }).rows)).toBe("b,a");
  });
});

describe("open conversation", () => {
  const data: ThreadData = {
    thread: {
      threadId: "t", subject: "S", drafts: [],
      messages: [
        { id: "m1", threadId: "t", from: { email: "a@x.test" }, to: ["me@x.test"], subject: "S", bodyText: "", receivedAt: "2026-01-01T10:00:00Z", isOutbound: false, authPass: true, isRead: true, isArchived: false, isStarred: false, labels: ["Work"] },
        { id: "m2", threadId: "t", from: { email: "me@x.test" }, to: ["a@x.test"], subject: "S", bodyText: "", receivedAt: "2026-01-01T11:00:00Z", isOutbound: true, authPass: true, isRead: true, isArchived: false, isStarred: false, labels: [] },
      ],
    },
    decisions: [],
  };

  it("reads its state from its messages and shows a change at once", () => {
    expect(threadState(data)).toEqual({ unread: false, starred: false, inInbox: true, hasReceived: true, inTrash: false, labels: ["Work"] });
    expect(threadState(applyToThread(data, { op: "trash" })).inTrash).toBe(true);
    expect(threadState(applyToThread(data, { op: "archive" })).inInbox).toBe(false);
    expect(threadState(applyToThread(data, { op: "star" })).starred).toBe(true);
    expect(threadState(applyToThread(applyToThread(data, { op: "star" }), { op: "unstar" })).starred).toBe(false);
    expect(threadState(applyToThread(data, { op: "mark_unread" })).unread).toBe(true);
    expect(threadState(applyToThread(data, { op: "add_label", label: "Later" })).labels).toEqual(["Later", "Work"]);
    expect(threadState(applyToThread(data, { op: "remove_label", label: "Work" })).labels).toEqual([]);
  });

  it("describes a finished change", () => {
    expect(describeChange({ op: "archive" }, 1)).toBe("Archived");
    expect(describeChange({ op: "add_label", label: "Work" }, 1200)).toBe("Labelled 1,200 conversations “Work”");
  });
});
