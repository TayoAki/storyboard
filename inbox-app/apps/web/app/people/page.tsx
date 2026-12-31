import { cleanPeopleFilter } from "@app/core";
import { getDb, latestPeopleScan, listPeople, PEOPLE_SORTS, type PeopleSort } from "@app/db";
import { filterFromParams, one, paramsFromFilter, type Params } from "@/components/people/filter";
import { filterChoices, pageOf, timezoneOf } from "@/components/people/page-data";
import { PeopleNav } from "@/components/people/PeopleNav";
import { PeopleTable } from "@/components/people/PeopleTable";
import { ReadMailbox } from "@/components/people/StartFilling";
import { EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Everybody the user is in touch with. */
export default async function PeoplePage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = await searchParams;
  const db = getDb();
  const filter = cleanPeopleFilter(filterFromParams(params));
  const sort = PEOPLE_SORTS.find((entry) => entry === one(params.sort)) ?? ("last" satisfies PeopleSort);
  const page = pageOf(params);
  const filtered = Object.keys(filter).length > 0;
  const [{ people, total }, choices, scan, tz] = await Promise.all([listPeople(db, account.id, filter, { sort, page }), filterChoices(account.id), latestPeopleScan(db, account.id), timezoneOf(account)]);
  const reading = scan?.status === "queued" || scan?.status === "scanning";
  const query = paramsFromFilter(filter);

  return (
    <>
      <PageHeader title="People" description="Everybody you are in touch with, built from your own mail." actions={<>{filtered && total > 0 && <LinkButton href={`/people/segments/new${query}`}>Save as segment</LinkButton>}<LinkButton href="/people/new" variant="primary" icon="plus">Add a person</LinkButton></>} />
      <PeopleNav />
      <Stack gap={5}>
        {(reading || (total === 0 && !filtered)) && <ReadMailbox scan={scan} tz={tz} sandbox={account.provider === "sandbox"} />}
        {total === 0 && !filtered ? (
          <EmptyState icon="users" title="Nobody here yet" description="Read your mailbox to start with the people you already write to, or add them one by one. After that, new mail adds people by itself." action={<LinkButton href="/people/import">Import a list</LinkButton>} />
        ) : (
          <PeopleTable key={query + sort + page} people={people} total={total} page={page} filter={filter} sort={sort} choices={choices} tz={tz} exportHref={`/api/people/export${query}`} />
        )}
      </Stack>
    </>
  );
}
