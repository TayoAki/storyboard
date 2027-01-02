import type { Inverse, MailChangePage, MailProvider } from "@app/mail";
import type { Queryable } from "./db";

/**
 * Keeps "read" and "out of the inbox" up to date for the emails that are
 * counted per sender and for the analytics. Nothing else is stored about a
 * message here, and an email nobody counted is ignored.
 */
export type MailState = { read?: boolean; putAway?: boolean };

export async function noteMailState(db: Queryable, accountId: string, messageId: string, state: MailState): Promise<void> {
  for (const table of ["sender_messages", "mail_facts"]) {
    await db.query(`update ${table} set read = coalesce($3, read), put_away = coalesce($4, put_away) where mail_account_id = $1 and message_id = $2`, [
      accountId, messageId, state.read ?? null, state.putAway ?? null,
    ]);
  }
}

const AFTER: Record<string, MailState> = {
  archive: { putAway: true }, unarchive: { putAway: false }, markRead: { read: true }, markUnread: { read: false },
  mark_read: { read: true }, mark_unread: { read: false },
  trash: { putAway: true }, untrash: { putAway: false },
};

/** The same mailbox, noting each change of these two states once it has been made. A note that fails never fails the change. */
export function notingMailState(provider: MailProvider, db: Queryable, accountId: string): MailProvider {
  const note = (messageId: string, state: MailState | undefined) =>
    state ? noteMailState(db, accountId, messageId, state).catch((error) => console.error("Could not note the state of an email:", error)) : undefined;
  return new Proxy(provider, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value !== "function") return value;
      if (name === "applyInverse") {
        return async (inverse: Inverse) => {
          await target.applyInverse(inverse);
          if ("messageId" in inverse) await note(inverse.messageId, inverse.op === "unfile" ? (inverse.unarchive ? AFTER.unarchive : undefined) : AFTER[inverse.op]);
        };
      }
      const state = typeof name === "string" ? AFTER[name] : undefined;
      if (!state) return value.bind(target);
      return async (messageId: string) => {
        const inverse = await value.call(target, messageId);
        await note(messageId, state);
        return inverse;
      };
    },
  });
}

/** What the mailbox's own history says: read, unread, archived and put back in any mail program. */
export async function noteMailChanges(db: Queryable, accountId: string, page: MailChangePage): Promise<void> {
  for (const change of page.changes) if (AFTER[change.op]) await noteMailState(db, accountId, change.messageId, AFTER[change.op]!);
  for (const seen of page.reads ?? []) await noteMailState(db, accountId, seen.messageId, { read: seen.read });
}
