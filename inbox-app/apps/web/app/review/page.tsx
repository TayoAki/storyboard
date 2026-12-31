import { getDb } from "@app/db";
import { AutoRefresh, ReviewControls } from "@/components/Buttons";
import { Badge, Card, DateTime, EmptyState, Grow, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction, SOURCE_TEXT } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const account = await currentAccount();
  if (!account) return null;
  const items = await getDb().query(
    `select a.id, a.type, a.params, a.policy_reason, a.tier, d.subject, d.from_email, d.rule_name, d.source, d.confidence, d.reason, d.created_at
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval' order by d.created_at desc, a.position`,
    [account.id],
  );

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader
        title="Review queue"
        description="Actions that will not run until you approve them: anything outbound that is not fully trusted, and anything the AI was unsure about."
      />
      <Stack gap={3}>
        {items.length === 0 && <EmptyState icon="check-circle" title="Nothing is waiting for you" description="Actions that need your approval will show up here." />}
        {items.map((item) => {
          const editable = ["send_lead_email", "reply", "draft_reply"].includes(item.type);
          return (
            <Card key={item.id}>
              <Stack gap={3}>
                <Row align="start" gap={3}>
                  <Grow style={{ flexBasis: 260 }}>
                    <strong>{describeAction(item.type, item.params)}</strong>
                    <div className="ui-muted">
                      For “{item.subject}” from {item.from_email} · <DateTime value={item.created_at} />
                    </div>
                    <div className="ui-muted">
                      Rule “{item.rule_name}” via {SOURCE_TEXT[item.source] ?? item.source}
                      {item.source === "model" && ` (confidence ${Number(item.confidence).toFixed(2)})`} · {item.reason}
                    </div>
                  </Grow>
                  <Badge tone="warn">{item.policy_reason}</Badge>
                </Row>
                {item.params.subject && <div className="ui-muted">Subject: {item.params.subject}</div>}
                <ReviewControls actionId={item.id} body={editable ? (item.params.body ?? "") : undefined} />
              </Stack>
            </Card>
          );
        })}
      </Stack>
    </>
  );
}
