import { searchParams as asParams, type SearchFields } from "@app/core";
import { getDb, searchMail } from "@app/db";
import { FindNav } from "@/components/mail/MailNav";
import { ResultsList } from "@/components/mail/ResultsList";
import { oneEach, tryPage } from "@/components/mail/server";
import { EmptyState, ErrorState, LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/mail/mail.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Large mail · Inbox app" };
const SIZES = [1, 5, 10, 25];

/** What takes up room in the mailbox. */
export default async function LargePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const asked = Number(oneEach(await searchParams).mb);
  const minMb = SIZES.includes(asked) ? asked : 5;
  const fields: SearchFields = { view: "all", minMb };
  const { page, failed } = await tryPage(() => searchMail(getDb(), account, fields, { limit: 50 }));
  const query = asParams(fields).toString();
  return (
    <>
      <PageHeader eyebrow="Mail" title="Large mail" description="Emails with their files, newest first. Archiving takes them out of the inbox; it does not free up room. What you delete goes to the trash, and the room is free once your mail service empties it." />
      <FindNav />
      <Row gap={2} style={{ marginBottom: "var(--s-4)" }}>
        <span className="ui-muted">At least</span>
        {SIZES.map((mb) => <LinkButton key={mb} size="sm" variant={mb === minMb ? "secondary" : "ghost"} aria-current={mb === minMb ? "page" : undefined} href={`/mail/large?mb=${mb}`}>{mb} MB</LinkButton>)}
      </Row>
      {failed || !page ? <ErrorState title="The list could not be loaded" message="The mailbox could not be read just now." action={<LinkButton href={`/mail/large?mb=${minMb}`}>Try again</LinkButton>} />
        : <ResultsList key={query} initial={page} query={query} view="all" empty={<EmptyState icon="mail" title={`No email of ${minMb} MB or more`} description={minMb > 1 ? "Try a smaller size." : "Nothing here takes up much room."} />} />}
    </>
  );
}
