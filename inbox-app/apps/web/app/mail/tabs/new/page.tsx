import { NamedSearchForm } from "@/components/mail/NamedSearchForm";
import { labelNames } from "@/components/mail/server";
import { FormFor } from "@/components/mail/Rights";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add an inbox tab · Inbox app" };

export default async function NewTabPage() {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow="Inbox tabs" title="Add a tab" description="Every conversation in the inbox that meets all of these conditions shows in the tab." />
      <FormFor need="act"><NamedSearchForm kind="tab" labels={await labelNames(account)} /></FormFor>
    </>
  );
}
