import { describe, expect, it } from "vitest";
import { foldQuiet, QUIET_ROW, rowCode } from "@/components/mail/quiet-row";
import type { ThreadRow } from "@/components/mail/types";

const NOW = Date.parse("2026-06-01T12:00:00Z");
let minute = 0;
const row = (threadId: string, more: Partial<ThreadRow> = {}): ThreadRow => ({
  threadId, participants: [{ name: threadId, email: `${threadId}@x.test` }], subject: `About ${threadId}`, snippet: "", latestAt: new Date(NOW - ++minute * 60_000).toISOString(), messageCount: 1,
  unread: false, starred: false, labels: [], hasDraft: false, acted: null, ...more,
});
const ids = (rows: ThreadRow[]) => rows.map((entry) => entry.threadId);

describe("one row for newsletters and notices", () => {
  const list = [row("ana"), row("n1", { quiet: true }), row("bo"), row("n2", { quiet: true, unread: true }), row("n3", { quiet: true }), row("cy")];

  it("stands where the newest was, and opens in place", () => {
    const closed = foldQuiet(list, false, NOW);
    expect(ids(closed.rows)).toEqual(["ana", QUIET_ROW, "bo", "cy"]);
    expect(ids(closed.members)).toEqual(["n1", "n2", "n3"]);
    expect(closed.rows[1]).toMatchObject({ messageCount: 3, unread: true, latestAt: list[1]!.latestAt });
    expect(closed.rows[1]!.participants.map((person) => person.name)).toEqual(["n1", "n2", "n3"]);
    expect(ids(foldQuiet(list, true, NOW).rows)).toEqual(["ana", QUIET_ROW, "n1", "n2", "n3", "bo", "cy"]);
  });

  it("leaves out what asks for the person, and does not make a row for one", () => {
    const own = [
      row("star", { quiet: true, starred: true }), row("draft", { quiet: true, hasDraft: true }), row("ask", { quiet: true, acted: "waiting" }), row("bad", { quiet: true, acted: "failed" }),
      row("code", { quiet: true, subject: "Your verification code is 418 207" }), row("only", { quiet: true, acted: "done" }),
    ];
    expect(foldQuiet(own, false, NOW)).toEqual({ rows: own, members: [] });
    expect(foldQuiet([], false, NOW)).toEqual({ rows: [], members: [] });
  });

  it("offers a code for a day", () => {
    const fresh = row("c", { subject: "Your verification code is 418 207", latestAt: new Date(NOW - 3_600_000).toISOString() });
    expect(rowCode(fresh, NOW)).toBe("418 207");
    expect(rowCode(fresh, NOW + 25 * 3_600_000)).toBeNull();
  });
});
