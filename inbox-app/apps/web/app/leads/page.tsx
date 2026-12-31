import { getDb, leadReport, listLeads, listLeadStages, listLostReasons, ensureLeadStages } from "@app/db";
import { Board, type BoardColumn } from "@/components/leads/Board";
import { LeadsNav } from "@/components/leads/LeadsNav";
import { todayIn } from "@/components/people/format";
import { timezoneOf } from "@/components/people/page-data";
import { SampleButton } from "@/components/people/StartFilling";
import { EmptyState, LinkButton, PageHeader, Row, WidePage } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
/** Cards shown per stage. Won and lost keep growing, so only their latest are here; the list has all. */
const SHOWN = { open: 60, won: 8, lost: 8 } as const;

/** The pipeline as a board. */
export default async function LeadsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const [stages, reasons, report, tz] = await Promise.all([listLeadStages(db, account.id), listLostReasons(db, account.id), leadReport(db, account.id, null), timezoneOf(account)]);
  const columns: BoardColumn[] = await Promise.all(stages.map(async (stage) => {
    const { leads, total } = await listLeads(db, account.id, { stageId: stage.id }, { sort: stage.kind === "open" ? "stage" : "newest", pageSize: SHOWN[stage.kind] });
    return { stage, leads, total, value: report.stages.find((entry) => entry.id === stage.id)?.value ?? [] };
  }));
  return (
    <WidePage>
      <PageHeader title="Leads" description="Who might buy, and where they stand." actions={<LinkButton href="/leads/new" variant="primary" icon="plus">New lead</LinkButton>} />
      <LeadsNav />
      {report.total === 0 ? (
        <EmptyState icon="star" title="No leads yet" description="A lead rule adds one for every enquiry your form tool reports. You can also add them yourself." action={<Row justify="center" gap={2}><LinkButton href="/leads/new">Add a lead</LinkButton><LinkButton href="/templates">Set up a lead rule</LinkButton>{account.provider === "sandbox" && <SampleButton />}</Row>} />
      ) : (
        <Board columns={columns} reasons={reasons} today={todayIn(tz)} />
      )}
    </WidePage>
  );
}
