import { getDb, getMailThread, mailReaderFor } from "@app/db";
import { myPreferences } from "@/components/mail/server";
import { MailPrefsProvider } from "@/components/mail/MailPrefs";
import { ThreadScreen } from "@/components/mail/ThreadScreen";
import type { ThreadData } from "@/components/mail/types";
import { ErrorState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Conversation · Inbox app" };

/** The address carries the id percent-encoded. A malformed one is used as it is, and is simply not found. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** One conversation at an address of its own, for links from elsewhere in the app. Another account's conversation is "not found". */
export default async function ThreadPage({ params }: { params: Promise<{ threadId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const threadId = decode((await params).threadId);
  const db = getDb();
  let data: ThreadData | null = null;
  let labels: string[] = [];
  let failed = false;
  try {
    const reader = mailReaderFor(db, account);
    const [found, names] = await Promise.all([getMailThread(db, account, threadId, {}, reader), reader.listLabels()]);
    // Through JSON, so the browser gets the same shapes the API gives it (dates as text).
    data = found && (JSON.parse(JSON.stringify(found)) as ThreadData);
    labels = names.map((label) => label.name);
  } catch (cause) {
    console.error("[mail] could not read the conversation", cause);
    failed = true;
  }
  if (!data) {
    return (
      <>
        <PageHeader eyebrow="Mail" title="Conversation" />
        <ErrorState
          title={failed ? "The conversation could not be loaded" : "This conversation is not in the mailbox"}
          message={failed ? "The mailbox could not be read just now. Try again in a moment." : "It may have been deleted, or the link is for another mailbox."}
          action={<LinkButton href="/mail" icon="arrow-left">Back to mail</LinkButton>}
        />
      </>
    );
  }
  return <MailPrefsProvider value={await myPreferences()}><ThreadScreen key={threadId} threadId={threadId} initial={data} labels={labels} /></MailPrefsProvider>;
}
