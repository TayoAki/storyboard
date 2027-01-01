import { getCleanupPreset, getDb, listCleanupRuns } from "@app/db";
import { notFound } from "next/navigation";
import { labelNames } from "@/components/cleanup/data";
import { RunHistory } from "@/components/cleanup/RunHistory";
import { SavedCleanup } from "@/components/cleanup/SavedCleanups";
import { SavedEditor } from "@/components/cleanup/SavedEditor";
import { toWire } from "@/components/cleanup/types";
import { LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Saved cleanup · Inbox app" };

/** One saved cleanup: its schedule, what it looks for and does, and the runs it made. */
export default async function SavedCleanupPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const preset = await getCleanupPreset(db, account.id, (await params).id);
  if (!preset) notFound();
  const [labels, runs] = await Promise.all([labelNames(account), listCleanupRuns(db, account.id, { presetId: preset.id, limit: 10 })]);
  const view = toWire(preset);
  return (
    <>
      <PageHeader eyebrow="Bulk archive" title={preset.name} description="A saved cleanup." actions={<LinkButton href="/cleanup/saved" icon="arrow-left">All saved cleanups</LinkButton>} />
      <Stack gap={6}>
        <SavedCleanup preset={view} detail />
        <Section title="What it looks for and does">
          <SavedEditor key={JSON.stringify([view.name, view.criteria, view.action])} preset={view} labels={labels} />
        </Section>
        <Section title="Its runs" description="The latest ten.">
          <RunHistory runs={runs.map(toWire)} />
        </Section>
      </Stack>
    </>
  );
}
