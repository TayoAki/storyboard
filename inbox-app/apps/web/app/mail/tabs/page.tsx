import { describeSearch } from "@app/core";
import { getDb, listMailTabs, MAX_TABS } from "@app/db";
import { SetupNav } from "@/components/mail/MailNav";
import { TabOrder } from "@/components/mail/TabOrder";
import { IfMay } from "@/components/mail/Rights";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/mail/mail.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbox tabs · Inbox app" };

export default async function TabsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const tabs = await listMailTabs(getDb(), account.id);
  const add = <IfMay need="act"><LinkButton href="/mail/tabs/new" icon="plus" variant="primary">Add a tab</LinkButton></IfMay>;
  return (
    <>
      <PageHeader eyebrow="Mail" title="Inbox tabs" description={`Split the inbox into up to ${MAX_TABS} tabs of your own. Tabs only change what you see: nothing is moved, labelled or archived.`} actions={tabs.length > 0 && tabs.length < MAX_TABS ? add : undefined} />
      <SetupNav />
      {tabs.length === 0
        ? <EmptyState icon="inbox" title="Your inbox is one list" description="Give your team, your customers or your newsletters a tab of their own. An email can be in several." action={add} />
        : <TabOrder key={tabs.map((tab) => tab.id + tab.name).join()} tabs={tabs.map((tab) => ({ id: tab.id, name: tab.name, what: describeSearch({ ...tab.search, view: "inbox" }) }))} />}
    </>
  );
}
