import { getDb, getMailTab } from "@app/db";
import { notFound } from "next/navigation";
import { NamedSearchForm } from "@/components/mail/NamedSearchForm";
import { decodeId, labelNames } from "@/components/mail/server";
import { mailHref } from "@/components/mail/types";
import { FormFor } from "@/components/mail/Rights";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Change an inbox tab · Inbox app" };

export default async function TabPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const [tab, labels] = await Promise.all([getMailTab(getDb(), account.id, decodeId((await params).id)), labelNames(account)]);
  if (!tab) notFound();
  return (
    <>
      <PageHeader eyebrow="Inbox tabs" title={tab.name} actions={<LinkButton icon="inbox" href={mailHref({ view: "inbox", tab: tab.id })}>See the tab</LinkButton>} />
      <FormFor need="act"><NamedSearchForm kind="tab" id={tab.id} name={tab.name} search={tab.search} labels={labels} /></FormFor>
    </>
  );
}
