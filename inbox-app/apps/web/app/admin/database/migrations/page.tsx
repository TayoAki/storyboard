import { getDb, migrationState } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { At } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { plural } from "@/components/admin/text";
import { Alert, Badge, LinkButton, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Migrations · Admin" };

export default async function AdminMigrationsPage() {
  await requireOperator();
  const { rows, missing, compared } = await migrationState(getDb());
  return (
    <>
      <AdminHeader title="Migrations" description="Changes to the shape of the database, newest first, beside the ones the worker's copy of the code knows." actions={<LinkButton href="/admin/database">Back to database</LinkButton>} />
      <Stack gap={5}>
        {!compared ? <Alert tone="info" title="Nothing to compare with">No worker has reported yet, so only what was applied is listed.</Alert>
          : missing > 0 ? <Alert tone="bad" title={`${plural(missing, "migration")} not applied`}>Run pnpm migrate.</Alert> : <Alert tone="good" title="Everything is applied" />}
        <SimpleTable
          caption="Migrations" columns={[{ header: "File" }, { header: "State" }, { header: "Applied" }]}
          rows={rows.map((row) => ({ key: row.name, cells: [row.name, row.applied_at === null ? <Badge key="s" tone="bad">Not applied</Badge> : row.known ? <Badge key="s" tone="good">Applied</Badge> : <Badge key="s" tone="warn">Newer than the worker</Badge>, row.applied_at ? <At key="a" value={row.applied_at} /> : ""] }))}
        />
      </Stack>
    </>
  );
}
