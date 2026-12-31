import { getCategoryRun, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiButton, AutoRefresh } from "@/components/Buttons";
import { isLive, ITEM_STATUS, plural, RUN_SCOPE, RUN_STATUS, sure } from "@/components/categories/text";
import { Alert, Badge, Card, DateTime, DescriptionList, LinkButton, PageHeader, ProgressBar, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function CategoryRunPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const found = await getCategoryRun(getDb(), account.id, (await params).id);
  if (!found) notFound();
  const { run, items } = found;
  const live = isLive(run.status);
  const looked = run.total - run.counts.pending;

  return (
    <>
      {live && <AutoRefresh seconds={2} />}
      <PageHeader
        eyebrow={<Link href="/categories">Categories</Link>}
        title="Sorting senders with AI"
        description={RUN_SCOPE[run.scope]}
        actions={live ? <ApiButton size="md" url={`/api/categories/runs/${run.id}/cancel`}>Cancel</ApiButton> : run.counts.suggested > 0 ? <LinkButton href="/categories/suggestions">Review suggestions</LinkButton> : undefined}
      />
      <Stack gap={5}>
        {run.error && <Alert tone={run.status === "budget" ? "warn" : "bad"} title={RUN_STATUS[run.status].text}>{run.error}</Alert>}
        <Card>
          <Stack gap={4}>
            <ProgressBar label={live ? "Senders looked at" : "Senders looked at in this run"} value={looked} max={run.total} />
            <DescriptionList
              items={[
                { term: "State", detail: <Badge tone={RUN_STATUS[run.status].tone}>{RUN_STATUS[run.status].text}</Badge> },
                { term: "Started", detail: <DateTime value={run.createdAt} /> },
                { term: "Result", detail: `${run.counts.assigned} sorted, ${run.counts.suggested} suggested, ${run.counts.none} without a clear category${run.counts.kept ? `, ${run.counts.kept} left as they were` : ""}${run.counts.failed ? `, ${run.counts.failed} failed` : ""}` },
                { term: "AI use", detail: run.model ? `${run.model} · ${run.tokensIn.toLocaleString("en")} tokens in, ${run.tokensOut.toLocaleString("en")} out` : "None yet" },
              ]}
            />
          </Stack>
        </Card>
        <Card flush title={plural(run.total, "sender")}>
          <SimpleTable
            caption="Senders in this run"
            columns={[{ header: "Sender" }, { header: "Result" }, { header: "Category" }, { header: "Why" }]}
            rows={items.map((item) => ({
              key: item.senderId,
              cells: [
                <div key="s" style={{ minWidth: 180, overflowWrap: "anywhere" }}><Link href={`/senders/${item.senderId}`}>{item.name || item.email}</Link>{item.name && <div className="ui-muted">{item.email}</div>}</div>,
                <Badge key="r" tone={ITEM_STATUS[item.status].tone}>{ITEM_STATUS[item.status].text}</Badge>,
                item.categoryName ? <span key="c">{item.categoryName}<div className="ui-muted">{sure(item.confidence)}</div></span> : "",
                <div key="w" style={{ minWidth: 200 }}>{item.reason}</div>,
              ],
            }))}
          />
        </Card>
      </Stack>
    </>
  );
}
