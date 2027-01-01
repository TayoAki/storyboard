import { categoryHistory, ensureCategories, getDb, getSenderDetail, listCategories, listColdChecks } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { describeChange, setBy } from "@/components/categories/text";
import { ColdBadge } from "@/components/cold-email/ColdBadge";
import { SenderPanel } from "@/components/senders/SenderPanel";
import { SenderActivity, SenderFacts } from "@/components/senders/SenderParts";
import { Card, DateTime, PageHeader, Row, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function SenderPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const detail = await getSenderDetail(db, account.id, (await params).id);
  if (!detail) notFound();
  await ensureCategories(db, account.id);
  const { sender } = detail;
  const [categories, history, cold] = await Promise.all([
    listCategories(db, account.id), categoryHistory(db, account.id, { senderId: sender.id, pageSize: 10 }), listColdChecks(db, account.id, { email: sender.email, pageSize: 5 }),
  ]);

  return (
    <>
      <PageHeader eyebrow={<Link href="/senders">Bulk unsubscribe</Link>} title={sender.name || sender.email} description={sender.name ? sender.email : `Writes from ${sender.domain}`} />
      <Stack gap={5}>
        <SenderPanel sender={sender} categories={categories} />
        <Card title="Their mail"><SenderFacts sender={sender} /></Card>
        <Card><Stack gap={5}><SenderActivity sender={sender} detail={detail} /></Stack></Card>
        {cold.total > 0 && (
          <Card title="Cold-email checks" description="What the filter thought of their latest emails.">
            <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {cold.checks.map((check) => (
                <li key={check.id}><Row gap={2}><ColdBadge check={check} /><Link href={`/cold-email/${check.id}`} style={{ overflowWrap: "anywhere" }}>{check.subject || "(no subject)"}</Link></Row></li>
              ))}
            </Stack>
          </Card>
        )}
        {history.total > 0 && (
          <Card title="Category history">
            <Timeline>
              {history.entries.map((entry) => <TimelineItem key={entry.id} title={describeChange(entry)} time={<DateTime value={entry.at} />}>{setBy(entry.source, entry.ruleName, null)}</TimelineItem>)}
            </Timeline>
          </Card>
        )}
      </Stack>
    </>
  );
}
