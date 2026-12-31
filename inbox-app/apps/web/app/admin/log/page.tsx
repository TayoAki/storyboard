import { getDb, listAdminLog, logChoices } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Filters, LogTable } from "@/components/admin/Bits";
import { one, requireOperator, type Search } from "@/components/admin/server";
import { ACTIONS, query, words } from "@/components/admin/text";
import { DownloadButton, EmptyState, LinkButton, Row, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Log · Admin" };
const PAGE = 100;

export default async function AdminLogPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const db = getDb();
  const params = await searchParams;
  const filter = { action: one(params.action), operator: one(params.operator), target: one(params.target) };
  const before = one(params.before);
  const [found, choices] = await Promise.all([listAdminLog(db, { ...filter, before, limit: PAGE + 1 }), logChoices(db)]);
  const entries = found.slice(0, PAGE);
  const filtered = Object.values(filter).some(Boolean);
  return (
    <>
      <AdminHeader title="Log" description="Every look at a customer and every change made in these screens, with who and why. Nobody can change or delete a line from the app." actions={<DownloadButton filename="admin-log.csv" href={`/api/admin/log/export${query(filter)}`}>Download</DownloadButton>} />
      <Stack gap={5}>
        <Filters action="/admin/log" fields={[
          { name: "action", label: "What", value: filter.action, options: choices.actions.map((value) => ({ value, label: ACTIONS[value] ?? words(value) })) },
          { name: "operator", label: "Who", value: filter.operator, options: choices.operators.map((value) => ({ value, label: value })) },
          { name: "target", label: "Id of what it was about", value: filter.target },
        ]} />
        {entries.length === 0 ? <EmptyState icon="list" title={filtered || before ? "Nothing fits" : "Nothing yet"} /> : <LogTable caption="Admin log" entries={entries} empty="Nothing." />}
        {(before || found.length > PAGE) && (
          <Row gap={2}>
            {before && <LinkButton href={`/admin/log${query(filter)}`}>Newest</LinkButton>}
            {found.length > PAGE && <LinkButton href={`/admin/log${query({ ...filter, before: entries.at(-1)!.id })}`}>Older</LinkButton>}
          </Row>
        )}
      </Stack>
    </>
  );
}
