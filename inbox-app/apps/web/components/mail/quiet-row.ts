import { CODE_HOURS, signInCode } from "@app/core";
import type { ThreadRow } from "./types";

/** The name of the one row that stands for the mail that can wait. No conversation has such an id. */
export const QUIET_ROW = "one-row:quiet";
export const isQuietRow = (row: Pick<ThreadRow, "threadId"> | null | undefined) => row?.threadId === QUIET_ROW;

/** The sign-in code in the newest email of a conversation, while it can still be of use. */
export function rowCode(row: Pick<ThreadRow, "subject" | "snippet" | "latestAt">, now = Date.now()): string | null {
  return now - Date.parse(row.latestAt) < CODE_HOURS * 3_600_000 ? signInCode({ subject: row.subject, text: row.snippet }) : null;
}

/** Goes into the one row: it can wait, and nothing about it asks for the person. */
const waits = (row: ThreadRow, now: number) => !!row.quiet && !row.starred && !row.hasDraft && row.acted !== "waiting" && row.acted !== "failed" && !rowCode(row, now);

/**
 * The list as it is shown: conversations that can wait are taken out and one
 * row for all of them stands where the newest was. Opened, they follow it. A
 * single one is left as it is: a row for one saves nothing.
 */
export function foldQuiet(rows: ThreadRow[], open: boolean, now = Date.now()): { rows: ThreadRow[]; members: ThreadRow[] } {
  const members = rows.filter((row) => waits(row, now));
  if (members.length < 2) return { rows, members: [] };
  const inside = new Set(members);
  const people = new Map(members.flatMap((row) => row.participants.slice(0, 1)).map((person) => [person.email.toLowerCase(), person]));
  const one: ThreadRow = {
    threadId: QUIET_ROW, participants: [...people.values()], subject: "Newsletters and notifications", snippet: "", latestAt: members[0]!.latestAt, messageCount: members.length,
    unread: members.some((row) => row.unread), starred: false, labels: [], hasDraft: false, acted: null,
  };
  return { members, rows: rows.flatMap((row) => (row === members[0] ? [one, ...(open ? members : [])] : inside.has(row) ? [] : [row])) };
}
