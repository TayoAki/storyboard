import { getDb, listPeopleFields } from "@app/db";
import { FieldManager } from "@/components/people/FieldManager";
import { PageHeader } from "@/components/ui";
import { PeopleNav } from "@/components/people/PeopleNav";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function FieldsPage() {
  const account = await currentAccount();
  if (!account) return null;

  return (
    <>
      <PageHeader title="Your own fields" description="Whatever you want to remember about people, companies and leads." />
      <PeopleNav />
      <FieldManager fields={await listPeopleFields(getDb(), account.id)} />
    </>
  );
}
