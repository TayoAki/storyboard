import { getDb, getLearningItem, listSeenChanges } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChangeTable } from "@/components/learning/ChangeTable";
import { DecisionButtons } from "@/components/learning/DecisionButtons";
import { because, effect, HOW, STATE } from "@/components/learning/text";
import { Alert, Badge, Card, DateTime, DescriptionList, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function LearningItemPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const item = await getLearningItem(db, account.id, (await params).id);
  if (!item) notFound();
  const changes = await listSeenChanges(db, account.id, { itemId: item.id, limit: 100 });
  const about =
    item.kind === "rule" ? { term: "Rule", detail: <Link href={`/rules/${item.ruleId}`}>{item.ruleName}</Link> }
    : item.kind === "cold" ? { term: "About", detail: <Link href="/cold-email">The cold-email filter</Link> }
    : { term: "Category", detail: <Link href="/categories">{item.categoryName}</Link> };

  return (
    <>
      <PageHeader
        eyebrow={<Link href="/learning">Learning</Link>}
        title={item.sender}
        description={effect(item)}
        actions={<DecisionButtons id={item.id} state={item.state} kind={item.kind} exclude={item.exclude} sender={item.sender} effect={effect(item)} ruleSends={item.ruleSends} size="md" />}
      />
      <Stack gap={5}>
        {item.state === "suggested" && item.ruleSends && !item.exclude && (
          <Alert tone="warn" title="This rule can send email">
            If you add this sender, the rule’s reply or forward may go out for their email without asking you first. That is why the app never adds a sender to such a rule by itself.
          </Alert>
        )}
        <Card title="Why">
          <Stack gap={4}>
            <div>{because(item)}{item.total > item.evidence && ` Together with what you decided inside the app, ${item.total} emails support it.`}</div>
            <DescriptionList
              items={[
                { term: "Now", detail: <Badge tone={STATE[item.state].tone}>{STATE[item.state].text}</Badge> },
                about,
                { term: "Applies to", detail: "This one address only, never everyone at its domain" },
                ...(item.state === "noticed" ? [{ term: "Suggested after", detail: `${item.needed} conversations` }] : []),
                ...(item.state === "learned" ? [{ term: "How", detail: <>{HOW[item.how ?? "user"]}{item.decidedAt && <>, <DateTime value={item.decidedAt} /></>}</> }] : []),
                ...(item.undoneAt ? [{ term: "Undone", detail: <DateTime value={item.undoneAt} /> }] : []),
              ]}
            />
          </Stack>
        </Card>
        <Card flush title="Evidence" description="Each change you made that this is based on. A conversation counts once.">
          <ChangeTable changes={changes} linkItems={false} empty="The changes behind this are more than 90 days old and are no longer kept." />
        </Card>
      </Stack>
    </>
  );
}
