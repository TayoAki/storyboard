import { getDb, listPeopleFields, listPeopleImports } from "@app/db";
import Link from "next/link";
import { dayTime } from "@/components/people/format";
import { ImportWizard } from "@/components/people/ImportWizard";
import { timezoneOf } from "@/components/people/page-data";
import { PeopleNav } from "@/components/people/PeopleNav";
import { RightsNotice } from "@/components/people/RightsNotice";
import { Badge, Card, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [fields, imports, tz] = await Promise.all([listPeopleFields(db, account.id, "contact"), listPeopleImports(db, account.id), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="Import" description="Bring in a list of people from a spreadsheet or another address book." />
      <PeopleNav />
      <Stack gap={5}>
        <RightsNotice need="mailbox">That includes bringing in and downloading everybody at once. You can add people one by one.</RightsNotice>
        <ImportWizard fields={fields.map(({ id, name }) => ({ id, name }))} />
        {imports.length > 0 && (
          <Card flush title="Earlier imports">
            <SimpleTable caption="Earlier imports" columns={[{ header: "File" }, { header: "When" }, { header: "New", align: "right" }, { header: "Updated", align: "right" }, { header: "Left out", align: "right" }]}
              rows={imports.map((entry) => ({ key: entry.id, cells: [<span key="f" style={{ display: "inline-block", minWidth: 120, overflowWrap: "anywhere" }}><Link href={`/people/import/${entry.id}`}>{entry.filename}</Link> {entry.status === "undone" && <Badge>Undone</Badge>}</span>, <span key="w" style={{ whiteSpace: "nowrap" }}>{dayTime(entry.createdAt, tz)}</span>, entry.created, entry.updated, entry.skipped] }))} />
          </Card>
        )}
      </Stack>
    </>
  );
}
