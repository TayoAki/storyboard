import { duplicatePeople, getDb, listMerges } from "@app/db";
import { DuplicateList, MergeHistory } from "@/components/people/DuplicateList";
import { timezoneOf } from "@/components/people/page-data";
import { PageHeader, Stack } from "@/components/ui";
import { PeopleNav } from "@/components/people/PeopleNav";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DuplicatesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [{ pairs, more }, merges, tz] = await Promise.all([duplicatePeople(db, account.id, 25), listMerges(db, account.id), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="Duplicates" description="One person, two entries. You decide; nothing is merged by itself." />
      <PeopleNav />
      <Stack gap={5}>
        <DuplicateList pairs={pairs} more={more} tz={tz} />
        {merges.length > 0 && <MergeHistory merges={merges} tz={tz} />}
      </Stack>
    </>
  );
}
