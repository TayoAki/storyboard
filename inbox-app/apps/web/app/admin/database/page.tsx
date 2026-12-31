import { databaseStorage, getDb, migrationState } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { count, howLong, plural, size } from "@/components/admin/text";
import { Alert, Grid, LinkButton, Section, SimpleTable, Stack, StatCard } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Database · Admin" };
const right = "right" as const;

export default async function AdminDatabasePage() {
  await requireOperator();
  const db = getDb();
  const [data, migrations] = await Promise.all([databaseStorage(db), migrationState(db)]);
  return (
    <>
      <AdminHeader title="Database" description="How big it is and what takes the room." actions={<LinkButton href="/admin/database/migrations">Migrations</LinkButton>} />
      <Stack gap={6}>
        {migrations.missing > 0 && <Alert tone="bad" title={`${plural(migrations.missing, "migration")} not applied`} actions={<LinkButton size="sm" href="/admin/database/migrations">See which</LinkButton>}>Run pnpm migrate before anything else.</Alert>}
        <Grid min={170}>
          <StatCard label="Size" value={size(data.bytes)} hint={plural(data.tables.length, "table")} />
          <StatCard label="Connections" value={count(data.connections)} hint={`${count(data.busy)} busy`} />
          <StatCard label="Longest open change" value={howLong(data.longest_seconds)} hint="long ones keep old rows around" />
          <StatCard label="Finished jobs kept" value={count(data.done_jobs)} />
        </Grid>
        <Section title="Largest tables" description="Row numbers are the database's own estimates. Rows left behind are cleared by the database itself.">
          <SimpleTable
            caption="Largest tables" columns={[{ header: "Table" }, { header: "Size", align: right }, { header: "Of it indexes", align: right }, { header: "Rows", align: right }, { header: "Left behind", align: right }, { header: "Last cleared" }]}
            rows={data.tables.slice(0, 25).map((table) => ({ key: table.name, cells: [table.name, size(table.bytes), size(table.index_bytes), count(table.rows), count(table.dead_rows), table.cleaned_at ? <Ago key="c" value={table.cleaned_at} /> : "Not yet"] }))}
          />
        </Section>
      </Stack>
    </>
  );
}
