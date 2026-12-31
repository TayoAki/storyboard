import { approverWords, eligibleApprovers, getDb, listApprovalRules } from "@app/db";
import Link from "next/link";
import { ApprovalRuleActions } from "@/components/team/Approvals";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Badge, Card, EmptyState, Grow, LinkButton, Row, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Who approves · Team · Inbox app" };

export default async function ApprovalRulesPage() {
  const page = await teamPage();
  if (!page) return null;
  const db = getDb();
  const rules = await listApprovalRules(db, page.account.id);
  const enough = await Promise.all(rules.map((rule) => eligibleApprovers(db, page.account.id, { ...rule, approverId: rule.approverActive ? rule.approverId : null })));
  const manage = page.can("team");
  return (
    <>
      <TeamHeader eyebrow="Team · Approvals" title="Who approves" description="Checked from the top; the first one that fits an action decides. With none that fits, any one member can approve." actions={manage && <LinkButton href="/team/approvals/rules/new" variant="primary" icon="plus">Add</LinkButton>} />
      {rules.length === 0 ? <EmptyState icon="check-circle" title="Any member can approve anything" description="Add a rule to send approvals to one person or role, or to ask for two people." action={manage && <LinkButton href="/team/approvals/rules/new">Add an approval rule</LinkButton>} /> : (
        <Stack gap={3}>
          {rules.map((rule, index) => (
            <Card key={rule.id}>
              <Row gap={3} align="start">
                <Grow style={{ flexBasis: 240 }}>
                  <strong>{index + 1}. {rule.covers === "sends" ? "Anything that sends an email" : "Everything that waits"}{rule.ruleName ? <> from “{rule.ruleName}”</> : ""}</strong>
                  <div>Approved by {approverWords(rule)}.</div>
                  <Row gap={2}>
                    {rule.approverId && !rule.approverActive && <Badge tone="warn" icon="alert">{rule.approverName} can no longer approve, so an admin decides</Badge>}
                    {enough[index]! < rule.needed && <Badge tone="bad" icon="alert">Not enough people can approve this now</Badge>}
                    {manage && <Link href={`/team/approvals/rules/${rule.id}`}>Edit</Link>}
                  </Row>
                </Grow>
                {manage && <ApprovalRuleActions id={rule.id} first={index === 0} last={index === rules.length - 1} />}
              </Row>
            </Card>
          ))}
        </Stack>
      )}
    </>
  );
}
