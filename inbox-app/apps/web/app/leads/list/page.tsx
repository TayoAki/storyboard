import { ensureLeadStages, getDb, leadOwners, leadSources, listLeads, listLeadStages, listLostReasons } from "@app/db";
import { leadFilterFromParams } from "@/components/leads/filter";
import { LeadsNav } from "@/components/leads/LeadsNav";
import { LeadsTable } from "@/components/leads/LeadsTable";
import type { Params } from "@/components/people/filter";
import { todayIn } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Every lead, with filters. The filter lives in the address, so a view can be kept. */
export default async function LeadListPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = await searchParams;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const { filter, sort } = leadFilterFromParams(params);
  const page = pageOf(params);
  const [{ leads, total }, stages, reasons, owners, sources, tz] = await Promise.all([listLeads(db, account.id, filter, { sort, page }), listLeadStages(db, account.id), listLostReasons(db, account.id), leadOwners(db, account.id), leadSources(db, account.id), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="All leads" actions={<LinkButton href="/leads/new" variant="primary" icon="plus">New lead</LinkButton>} />
      <LeadsNav />
      <LeadsTable key={JSON.stringify([filter, sort, page])} leads={leads} total={total} page={page} filter={filter} sort={sort} stages={stages} reasons={reasons} owners={owners} sources={sources} tz={tz} today={todayIn(tz)} />
    </>
  );
}
