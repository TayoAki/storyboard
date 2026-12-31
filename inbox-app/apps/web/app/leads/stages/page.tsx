import { ensureLeadStages, getDb, listLeadStages } from "@app/db";
import { LeadsNav } from "@/components/leads/LeadsNav";
import { StageEditor } from "@/components/leads/StageEditor";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function StagesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const stages = await listLeadStages(db, account.id);
  return (
    <>
      <PageHeader title="Stages" description="Your pipeline, in your words." />
      <LeadsNav />
      <StageEditor key={JSON.stringify(stages)} stages={stages} />
    </>
  );
}
