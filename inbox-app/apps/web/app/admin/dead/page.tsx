import { DEAD_PER_PAGE, deadJobs, errorLabel, getDb } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Filters, JobTable } from "@/components/admin/Bits";
import { one, pageOf, requireOperator, type Search } from "@/components/admin/server";
import { plural, query } from "@/components/admin/text";
import { EmptyState, Pagination, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Failed jobs · Admin" };

export default async function AdminDeadPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const search = await searchParams;
  const filter = { type: one(search.type), error: one(search.error), mailbox: one(search.mailbox) };
  const page = pageOf(search.page);
  const data = await deadJobs(getDb(), { ...filter, page });
  const filtered = !!(filter.type || filter.error || filter.mailbox);
  return (
    <>
      <AdminHeader title="Failed jobs" description="Jobs that used up all their tries, in every mailbox. Open one to see whether it can be run again." />
      <Stack gap={5}>
        <Filters action="/admin/dead" fields={[
          { name: "type", label: "Kind", value: filter.type, options: data.types.map((value) => ({ value, label: value })) },
          { name: "error", label: "Error", value: filter.error, options: data.errors.map((value) => ({ value, label: errorLabel(value) })) },
          { name: "mailbox", label: "Mailbox id", value: filter.mailbox },
        ]} />
        {data.total === 0 ? <EmptyState icon="check-circle" title={filtered ? "Nothing fits these filters" : "No failed jobs"} description={filtered ? undefined : "Every job so far has finished or is still being tried."} /> : (
          <>
            <JobTable caption="Failed jobs" jobs={data.jobs} empty="Nothing on this page." />
            <Pagination page={page} pageCount={Math.ceil(data.total / DEAD_PER_PAGE)} summary={plural(data.total, "job")} hrefFor={(next) => `/admin/dead${query({ ...filter, page: next })}`} />
          </>
        )}
      </Stack>
    </>
  );
}
