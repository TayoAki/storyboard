import { describeSearch, searchParams } from "@app/core";
import { getDb, listMailSearches } from "@app/db";
import Link from "next/link";
import { FindNav } from "@/components/mail/MailNav";
import { IfMay } from "@/components/mail/Rights";
import { Card, EmptyState, LinkButton, PageHeader, RelativeTime, SimpleTable } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Saved searches · Inbox app" };

export default async function SavedSearchesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const searches = await listMailSearches(getDb(), account.id);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Saved searches" description="Searches you use often, one press away." actions={<LinkButton href="/mail/search" icon="search">New search</LinkButton>} />
      <FindNav />
      {searches.length === 0 ? <EmptyState icon="star" title="No saved searches" description="Search for something, then press “Save this search”." action={<LinkButton href="/mail/search">Search mail</LinkButton>} /> : (
        <Card flush>
          <SimpleTable
            caption="Saved searches" columns={[{ header: "Search" }, { header: "Last used" }, { header: <span className="ui-sr-only">Change</span>, align: "right" }]}
            rows={searches.map((entry) => ({
              key: entry.id,
              cells: [
                <div key="n" style={{ overflowWrap: "anywhere" }}><Link href={`/mail/search?${searchParams(entry.search)}&saved=${entry.id}`}>{entry.name}</Link><div className="ui-muted">{describeSearch(entry.search)}</div></div>,
                entry.lastUsedAt ? <RelativeTime key="u" value={entry.lastUsedAt} /> : "Never",
                <IfMay key="e" need="act"><LinkButton size="sm" href={`/mail/searches/${encodeURIComponent(entry.id)}`} aria-label={`Change ${entry.name}`}>Change</LinkButton></IfMay>,
              ],
            }))}
          />
        </Card>
      )}
    </>
  );
}
