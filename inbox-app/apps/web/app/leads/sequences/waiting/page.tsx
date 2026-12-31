import { getDb, listEnrollments } from "@app/db";
import { EnrollmentTable } from "@/components/leads/EnrollmentTable";
import { LeadsNav, SequencesNav } from "@/components/leads/LeadsNav";
import type { Params } from "@/components/people/filter";
import { plural } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { EmptyState, PageHeader, Pagination, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 50;

/** Everybody whose sequence waits for the user: a draft to send, or a question to answer. */
export default async function SequencesWaitingPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const page = pageOf(await searchParams);
  const [{ people, total }, tz] = await Promise.all([listEnrollments(getDb(), account.id, { waiting: true }, { page, pageSize: PAGE }), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="Waiting for you" description="Drafts to check and send, and steps that need your answer. Nothing more happens for these people until you decide." />
      <LeadsNav />
      <SequencesNav waiting={total} />
      {total === 0 ? <EmptyState icon="check-circle" title="Nothing waits for you" description="Drafts that sequences write show up here." /> : (
        <Stack gap={4}><EnrollmentTable people={people} title={plural(total, "person", "people")} tz={tz} />{total > PAGE && <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => `/leads/sequences/waiting?page=${next}`} />}</Stack>
      )}
    </>
  );
}
