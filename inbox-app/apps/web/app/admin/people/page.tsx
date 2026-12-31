import { getDb, listCustomers, PER_PAGE } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, Filters, PersonLink } from "@/components/admin/Bits";
import { one, pageOf, requireOperator, type Search } from "@/components/admin/server";
import { count, plural, query } from "@/components/admin/text";
import { DateTime, EmptyState, Pagination, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "People · Admin" };

export default async function AdminPeoplePage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const params = await searchParams;
  const [search, page] = [one(params.search), pageOf(params.page)];
  const data = await listCustomers(getDb(), { search, page });
  return (
    <>
      <AdminHeader title="People" description="Everyone with an account. Opening one asks why, and is written in the log." />
      <Stack gap={5}>
        <Filters action="/admin/people" fields={[{ name: "search", label: "Name, address or id", value: search }]} />
        {data.total === 0 ? <EmptyState icon="users" title={search ? "Nobody fits" : "Nobody has signed up yet"} /> : (
          <>
            <SimpleTable
              caption="People" columns={[{ header: "Person" }, { header: "Name" }, { header: "Mailboxes", align: "right" }, { header: "Last seen" }, { header: "Joined" }]}
              rows={data.rows.map((row) => ({ key: row.id, cells: [<PersonLink key="p" id={row.id}>{row.email}</PersonLink>, row.name ?? "", count(row.mailboxes), row.last_seen ? <Ago key="s" value={row.last_seen} /> : "Not signed in", <DateTime key="j" value={row.created_at} dateOnly />] }))}
            />
            <Pagination page={page} pageCount={Math.ceil(data.total / PER_PAGE)} summary={plural(data.total, "person", "people")} hrefFor={(next) => `/admin/people${query({ search, page: next })}`} />
          </>
        )}
      </Stack>
    </>
  );
}
