import { getDb, listAllMailboxes, PER_PAGE } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, Filters, MailboxLink } from "@/components/admin/Bits";
import { one, pageOf, requireOperator, type Search } from "@/components/admin/server";
import { CELL, count, plural, query, words } from "@/components/admin/text";
import { Badge, EmptyState, Pagination, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mailboxes · Admin" };

export default async function AdminMailboxesPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const params = await searchParams;
  const filter = { search: one(params.search), state: one(params.state), provider: one(params.provider) };
  const page = pageOf(params.page);
  const data = await listAllMailboxes(getDb(), { ...filter, page });
  const filtered = !!(filter.search || filter.state || filter.provider);
  return (
    <>
      <AdminHeader title="Mailboxes" description="Every connected mailbox. Opening one asks why, and is written in the log." />
      <Stack gap={5}>
        <Filters action="/admin/mailboxes" fields={[
          { name: "search", label: "Address or id", value: filter.search },
          { name: "state", label: "State", value: filter.state, options: [{ value: "paused", label: "Paused" }, { value: "failing", label: "With failed jobs" }, { value: "disconnected", label: "Not connected" }] },
          { name: "provider", label: "Provider", value: filter.provider, options: data.providers.map((value) => ({ value, label: words(value) })) },
        ]} />
        {data.total === 0 ? <EmptyState title={filtered ? "No mailbox fits" : "No mailboxes yet"} /> : (
          <>
            <SimpleTable
              caption="Mailboxes" columns={[{ header: "Mailbox" }, { header: "Address" }, { header: "Provider" }, { header: "State" }, { header: "Waiting jobs", align: "right" }, { header: "Failed jobs", align: "right" }, { header: "Last email" }]}
              rows={data.rows.map((row) => ({ key: row.id, cells: [<MailboxLink key="m" id={row.id} />, <span key="a" style={CELL}>{row.email}</span>, words(row.provider), <Badge key="s" tone={row.paused ? "warn" : row.status === "active" ? "good" : "bad"}>{row.paused ? "Paused" : words(row.status)}</Badge>, count(row.waiting), count(row.dead), row.last_email ? <Ago key="l" value={row.last_email} /> : "None yet"] }))}
            />
            <Pagination page={page} pageCount={Math.ceil(data.total / PER_PAGE)} summary={plural(data.total, "mailbox", "mailboxes")} hrefFor={(next) => `/admin/mailboxes${query({ ...filter, page: next })}`} />
          </>
        )}
      </Stack>
    </>
  );
}
