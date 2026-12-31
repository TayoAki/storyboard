import { formatBytes } from "@app/core";
import { getDb, getLibraryFile, LIBRARY_LIMITS, listDraftingRules, listRuleFileUses } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeleteFile, FileDetails, FileRules } from "@/components/files/FileEditor";
import { UsesTable } from "@/components/files/UsesTable";
import { Card, DownloadButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function FilePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const file = await getLibraryFile(db, account.id, (await params).id);
  if (!file) notFound();
  const [rules, uses] = await Promise.all([listDraftingRules(db, account.id), listRuleFileUses(db, account.id, file.id)]);
  return (
    <>
      <PageHeader
        eyebrow={<Link href="/files">Files</Link>} title={file.name} description={formatBytes(file.size)}
        actions={<><DownloadButton href={`/api/files/${file.id}/download`} filename={file.name} /><DeleteFile id={file.id} name={file.name} rules={file.rules.length} /></>}
      />
      <Stack gap={5}>
        <FileRules
          key={file.rules.map((rule) => rule.id).join()} id={file.id} perRule={LIBRARY_LIMITS.perRule}
          rules={rules.map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, attached: rule.fileIds.includes(file.id), full: rule.fileIds.filter((other) => other !== file.id).length >= LIBRARY_LIMITS.perRule }))}
        />
        <FileDetails key={file.updatedAt.toISOString()} id={file.id} name={file.name} note={file.note} maxNote={LIBRARY_LIMITS.note} />
        <Card flush title="Lately on drafts"><UsesTable uses={uses} /></Card>
      </Stack>
    </>
  );
}
