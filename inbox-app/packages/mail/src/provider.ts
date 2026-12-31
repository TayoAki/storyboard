import type { Message } from "@app/core";

/** How to reverse a reversible action. Stored with every applied action. */
export type Inverse =
  | { op: "remove_label"; messageId: string; label: string }
  | { op: "unarchive"; messageId: string }
  | { op: "mark_unread"; messageId: string }
  | { op: "unstar"; messageId: string }
  | { op: "delete_draft"; draftId: string };

/**
 * The only way the app touches a mailbox. Reversible writes return their
 * inverse, or null when nothing changed (so there is nothing to undo).
 */
export interface MailProvider {
  getMessage(id: string): Promise<Message>;
  /** Read-only: ids of the most recent received messages, newest first. Used by dry runs and backfill. */
  listRecentMessageIds(limit: number): Promise<string[]>;

  addLabel(messageId: string, label: string): Promise<Inverse | null>;
  archive(messageId: string): Promise<Inverse | null>;
  markRead(messageId: string): Promise<Inverse | null>;
  star(messageId: string): Promise<Inverse | null>;
  createDraft(messageId: string, body: string): Promise<{ draftId: string; inverse: Inverse }>;

  /** Outbound: cannot be undone. */
  send(input: { to: string; subject: string; body: string }): Promise<{ messageId: string }>;
  reply(messageId: string, body: string): Promise<{ messageId: string }>;
  forward(messageId: string, to: string): Promise<{ messageId: string }>;

  applyInverse(inverse: Inverse): Promise<void>;
}
