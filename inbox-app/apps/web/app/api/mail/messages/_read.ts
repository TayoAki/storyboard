import { cleanEmailHtml, type CleanEmail, type Message } from "@app/core";
import { getDb, mailDetailsFor, mailReaderFor, showsPicturesFrom, type MailAccount, type MailPreferences } from "@app/db";
import { myPreferences } from "@/components/mail/server";

export type FormattedEmail = {
  message: Message; preferences: MailPreferences;
  /** Null: the email has no HTML version. */
  clean: CleanEmail | null; source: string | null;
  /** The user said to show pictures from this sender, and the sender was verified. An unverified sender could be anyone using that name. */
  picturesTrusted: boolean;
};

/** One email of this mailbox with its cleaned HTML. The HTML as it was sent leaves this function only to be cleaned again. */
export async function readFormatted(account: MailAccount, messageId: string): Promise<FormattedEmail> {
  const db = getDb();
  const [message, source, preferences] = await Promise.all([mailReaderFor(db, account).getMessage(messageId), mailDetailsFor(db, account).readHtml(messageId), myPreferences()]);
  const picturesTrusted = preferences.pictures === "ask" && message.authPass && !message.isOutbound && (await showsPicturesFrom(db, account.id, message.from.email));
  return { message, preferences, source, clean: source === null ? null : cleanEmailHtml(source), picturesTrusted };
}
