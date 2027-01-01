import { countCleanupRuns, getDb, listCleanupRuns } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { CleanupNav } from "@/components/cleanup/CleanupNav";
import { RunHistory } from "@/components/cleanup/RunHistory";
import { toWire } from "@/components/cleanup/types";
import { count, isRunActive } from "@/components/cleanup/words";
import { PageHeader, Pagination, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cleanup history · Inbox app" };

const PER_PAGE = 20;

/** Every run, by hand or scheduled, with what it did and its undo. */
export default async function CleanupHistoryPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const total = await countCleanupRuns(db, account.id);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const asked = Number((await searchParams).page);
  const page = Number.isInteger(asked) ? Math.min(pages, Math.max(1, asked)) : 1;
  const runs = await listCleanupRuns(db, account.id, { limit: PER_PAGE, offset: (page - 1) * PER_PAGE });
  return (
    <>
      {runs.some((run) => isRunActive(run.status)) && <AutoRefresh seconds={4} />}
      <PageHeader eyebrow="Bulk archive" title="History" description="Every cleanup, with what it did and its undo." />
      <CleanupNav current="/cleanup/history" />
      <Stack gap={4}>
        <RunHistory runs={runs.map(toWire)} />
        {pages > 1 && <Pagination page={page} pageCount={pages} hrefFor={(target) => `/cleanup/history?page=${target}`} summary={`${count(total)} runs`} />}
      </Stack>
    </>
  );
}
