import { cleanPeopleFilter } from "@app/core";
import Link from "next/link";
import { filterFromParams, type Params } from "@/components/people/filter";
import { filterChoices } from "@/components/people/page-data";
import { SegmentEditor } from "@/components/people/SegmentEditor";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Starts from the filter of the people list when it came from there. */
export default async function NewSegmentPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow={<Link href="/people/segments">Segments</Link>} title="New segment" />
      <SegmentEditor start={cleanPeopleFilter(filterFromParams(await searchParams))} choices={await filterChoices(account.id)} />
    </>
  );
}
