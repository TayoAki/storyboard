import { getColdCheck, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/activity/shared";
import { AutoRefresh } from "@/components/Buttons";
import { ColdBadge } from "@/components/cold-email/ColdBadge";
import { decidedBy, KIND, outcome } from "@/components/cold-email/text";
import { VerdictButtons } from "@/components/cold-email/VerdictButtons";
import { Alert, Card, DateTime, DescriptionList, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function ColdResultPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const found = await getColdCheck(getDb(), account.id, (await params).id);
  if (!found) notFound();
  const { check, allowed, senderId } = found;
  const cold = (check.correction ?? check.verdict) === "cold";
  const undoing = check.correction === "not_cold" && check.actions.some((action) => action.undoable || ["awaiting_approval", "scheduled", "pending", "executing"].includes(action.status));

  return (
    <>
      {undoing && <AutoRefresh seconds={2} />}
      <PageHeader
        eyebrow={<Link href="/cold-email">Cold email</Link>}
        title={check.subject || "(no subject)"}
        description={`From ${check.name ? `${check.name}, ` : ""}${check.email}`}
        actions={<VerdictButtons id={check.id} email={check.email} cold={cold} size="md" />}
      />
      <Stack gap={5}>
        {check.correction === "not_cold" && <Alert tone="good" title="You said this is not cold">{check.actions.length === 0 ? "The filter had done nothing to this email." : undoing ? "What the filter did is being undone." : "What the filter did has been undone."}{allowed ? " This sender is not judged any more." : ""}</Alert>}
        {check.correction === "cold" && <Alert tone="info" title="You said this was cold">The next email from this sender is treated as cold without asking the AI. This one was left where it is.</Alert>}
        <Card title="Why">
          <Stack gap={4}>
            <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>{check.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            <DescriptionList
              items={[
                { term: "Verdict", detail: <ColdBadge check={check} /> },
                { term: "Decided by", detail: decidedBy(check) },
                ...(check.kind ? [{ term: "What they want", detail: KIND[check.kind] ?? check.kind }] : []),
                { term: "Checked", detail: <DateTime value={check.createdAt} /> },
                ...(check.model ? [{ term: "Model", detail: check.model }] : []),
              ]}
            />
          </Stack>
        </Card>
        <Card title="What the filter did">
          {check.actions.length === 0 ? (
            <p className="ui-muted" style={{ margin: 0 }}>{outcome(check)}.</p>
          ) : (
            <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {check.actions.map((action) => <li key={action.id}><Row gap={2}>{describeAction(action.type, action.params ?? {})} <StatusBadge status={action.status} /></Row></li>)}
            </Stack>
          )}
        </Card>
        <Row gap={2}>
          {check.decisionId && <LinkButton href={`/activity/${check.decisionId}`}>Full story of this email</LinkButton>}
          {senderId && <LinkButton href={`/senders/${senderId}`}>About this sender</LinkButton>}
          {check.actions.some((action) => action.status === "awaiting_approval") && !check.correction && <LinkButton href="/review">Decide in the review queue</LinkButton>}
        </Row>
      </Stack>
    </>
  );
}
