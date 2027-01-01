import { describeCleanupAction, describeCleanupCriteria } from "@app/core";
import { getCleanupRun, getDb, listCleanupRunItems } from "@app/db";
import { notFound } from "next/navigation";
import { RunProgress } from "@/components/cleanup/RunProgress";
import { toWire } from "@/components/cleanup/types";
import { count, periodWords } from "@/components/cleanup/words";
import { Card, DateTime, DescriptionList, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cleanup · Inbox app" };

/** One cleanup run: live progress while it works, then what it did, what it skipped and why, and its undo. */
export default async function CleanupRunPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const run = await getCleanupRun(db, account.id, (await params).id);
  if (!run) notFound();
  const lists = await Promise.all(["failed", "undo_failed", "skipped"].map((status) => listCleanupRunItems(db, account.id, run.id, { statuses: [status], limit: 100 })));

  return (
    <>
      <PageHeader
        eyebrow="Bulk archive"
        title={run.presetName ?? describeCleanupAction(run.action)}
        description={run.trigger === "scheduled" ? `Scheduled run for ${periodWords(run.period)}.` : "A cleanup you started."}
        actions={<LinkButton href="/cleanup/history" icon="arrow-left">All cleanups</LinkButton>}
      />
      <Stack gap={5}>
        <RunProgress initialRun={toWire(run)} initialProblems={lists.flatMap((list) => list ?? [])} browse />
        <Card title="What this cleanup was">
          <DescriptionList
            items={[
              { term: "Criteria", detail: describeCleanupCriteria(run.criteria) },
              { term: "Action", detail: describeCleanupAction(run.action) },
              { term: "Preview matched", detail: `${count(run.previewed)} conversations` },
              { term: "Set out to change", detail: `${count(run.total)} conversations${run.previewed > run.total && run.status !== "held" ? " (the oldest; limited per run)" : ""}` },
              { term: "Started", detail: <DateTime value={run.createdAt} /> },
              ...(run.finishedAt ? [{ term: "Finished", detail: <DateTime value={run.finishedAt} /> }] : []),
              ...(run.undoneAt ? [{ term: "Undone", detail: <DateTime value={run.undoneAt} /> }] : []),
            ]}
          />
        </Card>
      </Stack>
    </>
  );
}
