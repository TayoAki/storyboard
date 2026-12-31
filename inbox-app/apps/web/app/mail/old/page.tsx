import { addDays, localDay, searchParams as asParams, type SearchFields } from "@app/core";
import { getAccountSettings, getDb, searchMail } from "@app/db";
import { FindNav } from "@/components/mail/MailNav";
import { ResultsList } from "@/components/mail/ResultsList";
import { oneEach, tryPage } from "@/components/mail/server";
import { EmptyState, ErrorState, LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/mail/mail.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Old mail · Inbox app" };
const AGES = [{ id: "3m", label: "3 months", days: 91 }, { id: "6m", label: "6 months", days: 182 }, { id: "1y", label: "1 year", days: 365 }, { id: "3y", label: "3 years", days: 1095 }];

/** What has been lying in the inbox for long. */
export default async function OldPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = oneEach(await searchParams);
  const age = AGES.find((entry) => entry.id === params.age) ?? AGES[1]!;
  const everywhere = params.in === "all";
  const db = getDb();
  const { timezone } = await getAccountSettings(db, account.id);
  const fields: SearchFields = { view: everywhere ? "all" : "inbox", before: addDays(localDay(new Date(), timezone), -age.days) };
  const { page, failed } = await tryPage(() => searchMail(db, account, fields, { limit: 50 }));
  const query = asParams(fields).toString();
  const href = (id: string, all: boolean) => `/mail/old?age=${id}${all ? "&in=all" : ""}`;
  return (
    <>
      <PageHeader eyebrow="Mail" title="Old mail" description="Conversations nobody has written in for long. Tick what you are done with and archive it." />
      <FindNav />
      <Row gap={4} style={{ marginBottom: "var(--s-4)" }}>
        <Row gap={2}>
          <span className="ui-muted">Older than</span>
          {AGES.map((entry) => <LinkButton key={entry.id} size="sm" variant={entry === age ? "secondary" : "ghost"} aria-current={entry === age ? "page" : undefined} href={href(entry.id, everywhere)}>{entry.label}</LinkButton>)}
        </Row>
        <Row gap={2}>
          <span className="ui-muted">In</span>
          <LinkButton size="sm" variant={everywhere ? "ghost" : "secondary"} aria-current={everywhere ? undefined : "page"} href={href(age.id, false)}>the inbox</LinkButton>
          <LinkButton size="sm" variant={everywhere ? "secondary" : "ghost"} aria-current={everywhere ? "page" : undefined} href={href(age.id, true)}>all mail</LinkButton>
        </Row>
      </Row>
      {failed || !page ? <ErrorState title="The list could not be loaded" message="The mailbox could not be read just now." action={<LinkButton href={href(age.id, everywhere)}>Try again</LinkButton>} />
        : <ResultsList key={query} initial={page} query={query} view={everywhere ? "all" : "inbox"} empty={<EmptyState icon="check-circle" title={`Nothing older than ${age.label}${everywhere ? "" : " in the inbox"}`} />} />}
    </>
  );
}
