import { getDb, getMailSearch } from "@app/db";
import { notFound } from "next/navigation";
import { NamedSearchForm } from "@/components/mail/NamedSearchForm";
import { decodeId, labelNames } from "@/components/mail/server";
import { FormFor } from "@/components/mail/Rights";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Change a saved search · Inbox app" };

export default async function SavedSearchPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const [search, labels] = await Promise.all([getMailSearch(getDb(), account.id, decodeId((await params).id)), labelNames(account)]);
  if (!search) notFound();
  return (
    <>
      <PageHeader eyebrow="Saved searches" title={search.name} />
      <FormFor need="act"><NamedSearchForm kind="search" id={search.id} name={search.name} search={search.search} labels={labels} /></FormFor>
    </>
  );
}
