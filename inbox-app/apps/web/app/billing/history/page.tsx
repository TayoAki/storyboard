import { billingHistory } from "@app/db";
import { BillingHeader } from "@/components/billing/Parts";
import { historyWords } from "@/components/billing/words";
import { Card, DateTime, EmptyState, LinkButton, Stack, Timeline, TimelineItem } from "@/components/ui";
import { sellingPage } from "@/lib/billing";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing history · Plan and billing · Inbox app" };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ before?: string | string[] }> }) {
  const page = await sellingPage();
  if (!page) return null;
  const asked = (await searchParams).before;
  const before = typeof asked === "string" && /^\d{1,18}$/.test(asked) ? asked : undefined;
  const { entries, more } = page.admin || page.customer ? await billingHistory(page.context.db, page.company.id, { limit: 30, before }) : { entries: [], more: false };
  return (
    <>
      <BillingHeader page={page} title="Billing history" description="What happened to the plan of this company, and who did it." actions={before && <LinkButton href="/billing/history">Newest</LinkButton>} />
      {!entries.length ? <EmptyState icon="clock" title={!(page.admin || page.customer) ? "Shown to the owner, admins and whoever pays" : before ? "Nothing older" : "Nothing yet"} description={page.admin || page.customer ? "Buying, changing and cancelling a plan are listed here." : undefined} /> : (
        <Stack gap={4}>
          <Card>
            <Timeline>
              {entries.map((entry) => {
                const words = historyWords(entry.kind, entry.planName, entry.detail);
                return <TimelineItem key={entry.id} title={words.title} tone={words.tone} icon={words.icon} time={<DateTime value={entry.at} />}>{[entry.actor && `By ${entry.actor}.`, words.detail].filter(Boolean).join(" ") || null}</TimelineItem>;
              })}
            </Timeline>
          </Card>
          {more && <div><LinkButton href={`/billing/history?before=${entries.at(-1)!.id}`}>Older</LinkButton></div>}
        </Stack>
      )}
    </>
  );
}
