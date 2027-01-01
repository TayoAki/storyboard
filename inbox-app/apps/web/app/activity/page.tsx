import { activityCounts, countActivity, getDb, listActivity } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { ActivityView } from "@/components/activity/ActivityView";
import { parseFilters } from "@/components/activity/filters";
import { RulesNav } from "@/components/rules/RulesNav";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const filters = parseFilters(await searchParams);
  const [initial, total, counts, rules] = await Promise.all([
    listActivity(db, account.id, filters, { limit: 30 }),
    countActivity(db, account.id, filters),
    activityCounts(db, account.id),
    db.query<{ id: string; name: string }>("select id, name from rules where mail_account_id = $1 order by position, created_at", [account.id]),
  ]);

  return (
    <>
      <PageHeader title="Activity" description="Everything the app did, why, and an undo for anything reversible." actions={<HelpLink article="activity-and-undo" />} />
      <RulesNav current="/activity" />
      <ActivityView initial={initial} total={total} filters={filters} rules={rules} counts={counts} />
    </>
  );
}
