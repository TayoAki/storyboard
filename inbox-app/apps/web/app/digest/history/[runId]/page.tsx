import { formatDay } from "@app/core";
import { getDb, getDigestRun, itemsOfRun } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { DigestSections, DigestStatus } from "@/components/digest/DigestView";
import { ItemsByRule } from "@/components/digest/lists";
import { Alert, Card, CodeBlock, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DigestRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const run = await getDigestRun(db, account.id, (await params).runId);
  if (!run) notFound();
  const items = await itemsOfRun(db, account.id, run.id);
  const back = run.digest_id ? `/digest/${run.digest_id}` : "/digest";

  return (
    <>
      {(run.status === "queued" || run.status === "sending") && <AutoRefresh />}
      <PageHeader eyebrow="Digests" title={run.subject ?? `${run.digest_name ?? "Digest"} for ${formatDay(run.day)}`} actions={<><DigestStatus status={run.status} /><LinkButton href={back} icon="arrow-left" size="sm">Back</LinkButton></>} />
      <Stack gap={5}>
        {(run.status === "failed" || run.status === "unknown") && (
          <Alert tone={run.status === "failed" ? "bad" : "warn"} title={run.status === "failed" ? "This digest could not be sent" : "This digest may not have been sent"}>
            {run.note} {items.length > 0 && "The saved emails below go into the next one, so none are lost."}
          </Alert>
        )}
        <Card title="Details">
          <DescriptionList
            items={[
              { term: "Digest", detail: `${run.digest_name ?? "Unknown"}${run.digest_id ? "" : " (deleted)"}${run.kind === "test" ? ", as a test" : ""}` },
              { term: "Sent to", detail: run.recipient },
              { term: "For", detail: formatDay(run.day) },
              { term: run.sent_at ? "Sent" : "Built", detail: <DateTime value={run.sent_at ?? run.created_at} /> },
              ...(run.period_start && run.period_end ? [{ term: "Covers", detail: <><DateTime value={run.period_start} /> to <DateTime value={run.period_end} /></> }] : []),
              ...(run.note && run.status === "skipped" ? [{ term: "Why no email", detail: run.note }] : []),
            ]}
          />
        </Card>
        {items.length > 0 && (
          <Card title="Saved emails in this digest" description={run.status === "sent" ? "The complete list. Open one to see what the rules did with it." : undefined}>
            <ItemsByRule items={items} />
          </Card>
        )}
        {run.content ? <Card title="What it said"><DigestSections sections={run.content.sections} /></Card> : <EmptyState compact icon="clock" title="Not built yet" description="The worker builds and sends it within moments." />}
        {run.body && <Card title="The email as sent"><CodeBlock>{run.body}</CodeBlock></Card>}
      </Stack>
    </>
  );
}
