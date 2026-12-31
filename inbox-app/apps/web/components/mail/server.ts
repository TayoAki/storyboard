import { DEFAULT_MAIL_PREFERENCES, getDb, getMailPreferences, mailReaderFor, type MailPreferences, type MailAccount, type MailThreadPage } from "@app/db";
import { currentUser } from "@/lib/account";
import type { ThreadPage } from "./types";

/** An id from an address. A malformed one is used as it is, and is simply not found. */
export function decodeId(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
/** The mailbox's labels for a form. A mailbox that cannot be read just now gives none: the form still works. */
export async function labelNames(account: MailAccount): Promise<string[]> {
  try {
    return (await mailReaderFor(getDb(), account).listLabels()).map((label) => label.name);
  } catch (cause) {
    console.error("[mail] could not read the labels", cause);
    return [];
  }
}
/** Through JSON, so the browser gets the same shapes the API gives it (dates as text). */
export const plainPage = (page: MailThreadPage): ThreadPage => JSON.parse(JSON.stringify(page)) as ThreadPage;
/** Read a page of mail, or say that it could not be read. */
export async function tryPage(read: () => Promise<MailThreadPage | null>): Promise<{ page: ThreadPage | null; failed: boolean }> {
  try {
    const page = await read();
    return { page: page && plainPage(page), failed: false };
  } catch (cause) {
    console.error("[mail] could not read the mailbox", cause);
    return { page: null, failed: true };
  }
}
/** The address parameters of a page, one value each. */
export const oneEach = (raw: Record<string, string | string[] | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(raw).flatMap(([name, value]) => { const one = Array.isArray(value) ? value[0] : value; return one ? [[name, one]] : []; }));
/** How the signed-in person reads mail: theirs, whichever mailbox they are in. */
export async function myPreferences(): Promise<MailPreferences> {
  const user = await currentUser();
  return user ? getMailPreferences(getDb(), user.id) : { ...DEFAULT_MAIL_PREFERENCES };
}
