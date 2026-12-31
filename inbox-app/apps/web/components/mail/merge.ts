import { byNewest } from "./list-state";
import type { ThreadRow } from "./types";

/** One mailbox's part of the list with all mailboxes together. */
export type Box = { id: string; email: string; label: string | null; rows: ThreadRow[]; cursor: string | null; /** Why it could not be read. */ error: string | null };
export type MergedRow = ThreadRow & { box: string };

/**
 * All mailboxes' rows in one order, newest first, as far down as every
 * mailbox has been read. Below that point an older mailbox could still have
 * something newer, so rows there wait (`held`) until more is loaded.
 */
export function mergeBoxes(boxes: Box[]): { rows: MergedRow[]; held: number; next: string[] } {
  const all = boxes.flatMap((box) => box.rows.map((row) => ({ ...row, box: box.id })));
  all.sort((a, b) => byNewest(a, b) || (a.box < b.box ? -1 : a.box > b.box ? 1 : 0));
  // The newest "last loaded row" among the mailboxes that have more.
  const open = boxes.filter((box) => box.cursor !== null && !box.error);
  const edge = open.map((box) => box.rows[box.rows.length - 1]?.latestAt ?? "9999").sort().pop();
  const rows = edge === undefined ? all : all.filter((row) => row.latestAt >= edge);
  return { rows, held: all.length - rows.length, next: open.filter((box) => (box.rows[box.rows.length - 1]?.latestAt ?? "9999") === edge).map((box) => box.id) };
}
