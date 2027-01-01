import { activeCleanupRun, ensureCategories, getCategorySettings, getDb, listArchiveBatches, listCategories, listCategoryRuns, listCleanupPresets, listSenders, senderVolumes } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { isLive } from "@/components/categories/text";
import { BulkArchive } from "@/components/cleanup/BulkArchive";
import { grouped } from "@/components/cleanup/groups";
import { Alert, EmptyState, LinkButton, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Bulk archive · Inbox app" };

/** Old mail out of the way, one kind of sender at a time. */
export default async function BulkArchivePage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureCategories(db, account.id);
  const [categories, senders, volumes, batches, settings, runs, presets, busy] = await Promise.all([
    listCategories(db, account.id), listSenders(db, account.id), senderVolumes(db, account.id), listArchiveBatches(db, account.id),
    getCategorySettings(db, account.id), listCategoryRuns(db, account.id, 1), listCleanupPresets(db, account.id), activeCleanupRun(db, account.id),
  ]);
  const sorting = runs.find((run) => isLive(run.status)) ?? null;
  return (
    <>
      {sorting && <AutoRefresh />}
      <BulkArchive
        groups={grouped(categories, senders, volumes)} categories={categories.map(({ id, name, color }) => ({ id, name, color }))} batches={batches}
        autoNew={settings.autoNew} sorting={sorting && { id: sorting.id, total: sorting.total }}
        empty={<EmptyState icon="users" title="No senders yet" description="As soon as the app handles an email, its sender shows up here." action={<LinkButton href="/sandbox">Deliver a test email</LinkButton>} />}
      >
        <Stack gap={3}>
          {presets.filter((item) => item.pausedAt).map((item) => (
            <Alert key={item.id} tone="warn" title={`The scheduled cleanup “${item.name}” is on hold`} actions={<LinkButton size="sm" href={`/cleanup/saved/${item.id}`}>Look at it</LinkButton>}>{item.pausedReason}</Alert>
          ))}
          {busy && <Alert tone="info" title="A cleanup is running" actions={<LinkButton size="sm" href={`/cleanup/${busy.id}`}>See progress</LinkButton>} />}
        </Stack>
      </BulkArchive>
    </>
  );
}
