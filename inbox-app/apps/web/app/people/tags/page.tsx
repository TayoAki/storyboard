import { getDb, listPeopleTags } from "@app/db";
import { TagManager } from "@/components/people/TagManager";
import { PageHeader } from "@/components/ui";
import { PeopleNav } from "@/components/people/PeopleNav";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function TagsPage() {
  const account = await currentAccount();
  if (!account) return null;

  return (
    <>
      <PageHeader title="Tags" description="Your own groups. A person can have as many as you like." />
      <PeopleNav />
      <TagManager tags={await listPeopleTags(getDb(), account.id)} />
    </>
  );
}
