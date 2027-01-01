import { getDb, listMailTabs, listMailThreads, listTabThreads } from "@app/db";
import { FocusScreen } from "@/components/mail/FocusScreen";
import { FindNav } from "@/components/mail/MailNav";
import { MailPrefsProvider } from "@/components/mail/MailPrefs";
import { oneEach, tryPage, myPreferences } from "@/components/mail/server";
import { ErrorState, LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Focus · Inbox app" };
const ROUND = 25;

/** Go through the inbox one conversation at a time. `of` says which part: unread, everything, or one of the user's tabs. */
export default async function FocusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [preferences, tabs, params] = await Promise.all([myPreferences(), listMailTabs(db, account.id), searchParams]);
  const { of: asked, aloud } = oneEach(params);
  const of = asked === "all" || tabs.some((tab) => tab.id === asked) ? asked! : "unread";
  const { page, failed } = await tryPage(() => (of === "all" || of === "unread" ? listMailThreads(db, account, { view: "inbox", unreadOnly: of === "unread", limit: ROUND }) : listTabThreads(db, account, of, { limit: ROUND })));
  const address = of === "unread" ? "/mail/focus" : `/mail/focus?of=${encodeURIComponent(of)}`;
  return (
    <MailPrefsProvider value={preferences}>
      <PageHeader eyebrow="Mail" title="Focus" description={`One conversation at a time, up to ${ROUND} in a round. Keeping one marks it read. Or have them read to you, and say what to do.`} />
      <FindNav />
      <Row gap={2} style={{ marginBottom: "var(--s-4)" }}>
        <span className="ui-muted">Go through</span>
        {[{ id: "unread", name: "Unread" }, { id: "all", name: "The whole inbox" }, ...tabs].map((entry) => (
          <LinkButton key={entry.id} size="sm" variant={entry.id === of ? "secondary" : "ghost"} aria-current={entry.id === of ? "page" : undefined} href={entry.id === "unread" ? "/mail/focus" : `/mail/focus?of=${encodeURIComponent(entry.id)}`}>{entry.name}</LinkButton>
        ))}
      </Row>
      {failed || !page ? <ErrorState title="Your mail could not be loaded" message="The mailbox could not be read just now." action={<LinkButton href={address}>Try again</LinkButton>} /> : <FocusScreen key={of} own={account.email} rows={page.threads} more={page.nextCursor !== null} returnTo={address} aloud={aloud === "1"} />}
    </MailPrefsProvider>
  );
}
