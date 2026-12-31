import { getDb } from "@app/db";
import { ApiButton, AutoRefresh } from "@/components/Buttons";
import { Badge, Card, DateTime, EmptyState, Grow, LinkButton, PageHeader, Row, Section, Stack, type Tone } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction, SOURCE_TEXT, STATUS_TEXT, STATUS_TONE } from "@/lib/labels";

export const dynamic = "force-dynamic";

const tone = (status: string): Tone => (STATUS_TONE[status] || "neutral") as Tone;

export default async function ActivityPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const decisions = await db.query("select * from decisions where mail_account_id = $1 order by created_at desc limit 50", [account.id]);
  const actions = decisions.length
    ? await db.query("select * from actions_log where decision_id = any($1) order by position", [decisions.map((d) => d.id)])
    : [];
  const dead = await db.query("select id, type, last_error, finished_at from jobs where status = 'dead' order by finished_at desc limit 20");
  const [queue] = await db.query("select count(*) filter (where status in ('queued','running'))::int as waiting from jobs");

  const recent = (
    <Stack gap={3}>
      {decisions.length === 0 && (
        <EmptyState
          title="Nothing yet"
          description="Send a test email from the Sandbox inbox to see what the rules do with it."
          action={<LinkButton href="/sandbox">Open the Sandbox inbox</LinkButton>}
        />
      )}
      {decisions.map((decision) => {
        const mine = actions.filter((action) => action.decision_id === decision.id);
        return (
          <Card key={decision.id}>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 260 }}>
                <strong>{decision.subject}</strong>
                <div className="ui-muted">
                  {decision.from_email} · <DateTime value={decision.created_at} />
                </div>
                <div className="ui-muted">
                  {decision.rule_name ? `Rule “${decision.rule_name}” via ${SOURCE_TEXT[decision.source] ?? decision.source}` : "No rule"}
                  {decision.source === "model" && decision.confidence != null && ` (confidence ${Number(decision.confidence).toFixed(2)})`}
                  {" · "}
                  {decision.reason}
                </div>
              </Grow>
              <Badge tone={tone(decision.status)}>{STATUS_TEXT[decision.status] ?? decision.status}</Badge>
            </Row>
            {mine.length > 0 && (
              <Stack gap={2} style={{ marginTop: "var(--s-3)", paddingTop: "var(--s-3)", borderTop: "1px dashed var(--line)" }}>
                {mine.map((action) => (
                  <Row key={action.id} gap={3} justify="between">
                    <Grow style={{ flexBasis: 220 }}>
                      {describeAction(action.type, action.params)} <Badge tone={tone(action.status)}>{STATUS_TEXT[action.status] ?? action.status}</Badge>{" "}
                      <span className="ui-muted">{action.error ?? action.policy_reason}</span>
                    </Grow>
                    {action.status === "applied" && action.inverse && <ApiButton url={`/api/actions/${action.id}/undo`}>Undo</ApiButton>}
                    {action.status === "applied" && !action.inverse && action.tier === 2 && <span className="ui-muted">Sent, cannot be undone</span>}
                  </Row>
                ))}
              </Stack>
            )}
          </Card>
        );
      })}
    </Stack>
  );

  return (
    <>
      <AutoRefresh />
      <PageHeader
        title="Activity"
        description={`Everything the app did, why, and an undo for anything reversible.${queue.waiting > 0 ? ` ${queue.waiting} job(s) in progress.` : ""}`}
      />
      {dead.length > 0 ? (
        <Stack gap={6}>
          <Section title="Failed after all retries">
            <Stack gap={3}>
              {dead.map((job) => (
                <Card key={job.id} tone="bad">
                  <Row align="start" gap={3}>
                    <Grow style={{ flexBasis: 260 }}>
                      <strong>{job.type}</strong>
                      <div className="ui-muted">{job.last_error}</div>
                    </Grow>
                    <ApiButton url={`/api/jobs/${job.id}/retry`}>Retry</ApiButton>
                  </Row>
                </Card>
              ))}
            </Stack>
          </Section>
          <Section title="Recent">{recent}</Section>
        </Stack>
      ) : (
        recent
      )}
    </>
  );
}
