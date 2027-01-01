import { getDb, listCleanupPresets, MAX_CLEANUP_PRESETS } from "@app/db";
import { CleanupNav } from "@/components/cleanup/CleanupNav";
import { SavedCleanups } from "@/components/cleanup/SavedCleanups";
import { toWire } from "@/components/cleanup/types";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Saved cleanups · Inbox app" };

/** The account's own cleanups, each with its schedule. */
export default async function SavedCleanupsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const presets = await listCleanupPresets(getDb(), account.id);
  return (
    <>
      <PageHeader
        eyebrow="Bulk archive"
        title="Saved cleanups"
        description={`Run them again with a preview, or let them run by themselves every week or month. You can keep up to ${MAX_CLEANUP_PRESETS}.`}
        actions={presets.length > 0 && <LinkButton href="/cleanup/new" variant="primary" icon="plus">New cleanup</LinkButton>}
      />
      <CleanupNav current="/cleanup/saved" />
      <SavedCleanups presets={presets.map(toWire)} />
    </>
  );
}
