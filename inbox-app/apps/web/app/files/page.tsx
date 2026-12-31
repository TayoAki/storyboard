import { formatBytes } from "@app/core";
import { getDb, LIBRARY_LIMITS, listLibraryFiles, listRuleFileUses } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { AddFiles } from "@/components/files/AddFiles";
import { UsesTable } from "@/components/files/UsesTable";
import { Card, DateTime, EmptyState, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Files · Inbox app" };

export default async function FilesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [files, uses] = await Promise.all([listLibraryFiles(db, account.id), listRuleFileUses(db, account.id)]);
  const used = files.reduce((sum, file) => sum + file.size, 0);
  return (
    <>
      <PageHeader title="Files" description="Files your rules can attach to the replies they draft." actions={<HelpLink article="attach-files" />} />
      <Stack gap={5}>
        <AddFiles maxBytes={LIBRARY_LIMITS.file} />
        <Card flush title="Your files" description={files.length > 0 ? `${files.length} of ${LIBRARY_LIMITS.files} files, ${formatBytes(used)} of ${formatBytes(LIBRARY_LIMITS.total)}` : undefined}>
          <SimpleTable
            caption="Your files"
            columns={[{ header: "File" }, { header: "Size" }, { header: "Attached by" }, { header: "Added" }]}
            rows={files.map((file) => ({
              key: file.id,
              cells: [
                <div key="n" style={{ minWidth: 160, overflowWrap: "anywhere" }}><Link href={`/files/${file.id}`}>{file.name}</Link>{file.note && <div className="ui-muted">{file.note}</div>}</div>,
                <span key="s" style={{ whiteSpace: "nowrap" }}>{formatBytes(file.size)}</span>,
                <div key="r" style={{ minWidth: 120 }}>{file.rules.length > 0 ? file.rules.map((rule) => rule.name).join(", ") : <span className="ui-muted">No rule yet</span>}</div>,
                <DateTime key="d" value={file.createdAt} dateOnly />,
              ],
            }))}
            empty={<EmptyState compact icon="upload" title="No files yet" description="Add one above, then choose the rules that should attach it." />}
          />
        </Card>
        {(files.length > 0 || uses.length > 0) && <Card flush title="Lately on drafts"><UsesTable uses={uses} /></Card>}
      </Stack>
    </>
  );
}
