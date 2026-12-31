import { getDb, listDraftContexts } from "@app/db";
import Link from "next/link";
import { DraftingNav } from "@/components/drafting/DraftingNav";
import { SuppliedList } from "@/components/drafting/SuppliedList";
import { Card, DateTime, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DraftHistoryPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const { item } = await searchParams;
  const records = await listDraftContexts(getDb(), account.id, { limit: 50, itemId: item?.slice(0, 80) });
  const filtered = records.find((record) => record.items.some((entry) => entry.id === item))?.items.find((entry) => entry.id === item);

  return (
    <>
      <PageHeader title="Recent drafts" description="Why did it say that? For each reply the app drafted: what it was given from your profile, saved replies and facts. The email itself is not kept here." />
      <DraftingNav current="history" />
      <Stack gap={3}>
        {item && (
          <Row gap={2}>
            <span>{filtered ? <>Drafts that were given “{filtered.title}”</> : "Drafts that were given one item"}</span>
            <LinkButton href="/drafting/history" size="sm">Show all</LinkButton>
          </Row>
        )}
        {records.length === 0 ? (
          <EmptyState icon="reply" title={item ? "No draft has used it yet" : "No drafts recorded yet"} description="When a rule drafts a reply and your profile, a saved reply or a fact was used, it is listed here." action={<LinkButton href="/drafting/playground" icon="zap">Try a draft</LinkButton>} />
        ) : (
          records.map((record) => (
            <Card key={record.id}>
              <Stack gap={3}>
                <Row align="start" gap={3}>
                  <Grow style={{ flexBasis: 260 }}>
                    <Link href={`/activity/${record.decisionId}`}><strong>{record.subject || "(no subject)"}</strong></Link>
                    <div className="ui-muted">from {record.fromEmail}{record.ruleName ? <> · rule “{record.ruleName}”</> : null}</div>
                  </Grow>
                  <span className="ui-muted"><DateTime value={record.createdAt} /></span>
                </Row>
                <SuppliedList supplied={{ profile: record.profileUsed, items: record.items }} />
              </Stack>
            </Card>
          ))
        )}
      </Stack>
    </>
  );
}
