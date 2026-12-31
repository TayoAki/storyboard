import { getDb, listCategorySuggestions } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { SuggestionList } from "@/components/categories/SuggestionList";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function SuggestionsPage() {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow={<Link href="/categories">Categories</Link>} title="Suggestions" description="Senders the AI was not sure about. Accepting one makes it your own choice." actions={<HelpLink article="sender-categories" />} />
      <SuggestionList suggestions={await listCategorySuggestions(getDb(), account.id)} />
    </>
  );
}
