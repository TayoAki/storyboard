/**
 * What changed in a mailbox since a position. Used to notice what a person
 * does in their own mail program. A provider reports every change, whoever
 * made it: telling the app's own changes from the user's is the reader's job
 * (packages/db/src/learning-match.ts).
 */
export type MailChangeOp = "add_label" | "remove_label" | "archive" | "unarchive" | "mark_spam" | "unmark_spam";

export type MailChange = {
  /** Where this change sits in the mailbox's history: a whole number as text. Several changes may share one. */
  position: string;
  messageId: string;
  threadId: string;
  op: MailChangeOp;
  /** The label's name, for the two label changes. */
  label?: string;
  /** When it happened, if the provider says. Gmail does not. */
  at?: Date;
};

export type MailChangePage = {
  /** Oldest first. Only the six kinds above: starring and deleting are left out, and reading is in `reads`. */
  changes: MailChange[];
  /** Emails that became read or unread, oldest first, if the provider says. */
  reads?: { messageId: string; read: boolean }[];
  /** Everything up to here is in `changes`. Pass it as `since` next time. Never lower than `since`. */
  position: string;
  /** True when there is more to read straight away. */
  more: boolean;
};

/** The history no longer reaches back to the position asked for. Start again from `changePosition()`; what lies between is lost. */
export class ChangesTooOld extends Error {
  constructor(since: string) {
    super(`The mailbox no longer keeps its history from position ${since}`);
    this.name = "ChangesTooOld";
  }
}

export const isPosition = (value: unknown): value is string => typeof value === "string" && /^\d{1,30}$/.test(value);
/** Positions are whole numbers that may be larger than a JavaScript number can hold exactly. */
export const comparePositions = (a: string, b: string): number => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
export const laterPosition = (a: string, b: string): string => (comparePositions(a, b) >= 0 ? a : b);
